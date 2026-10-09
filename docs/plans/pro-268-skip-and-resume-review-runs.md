# PRO-268: Save skipped candidates and resume review runs

| Field                    | Value                                                                                                                                                                                                                        |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Status                   | `Superseded` by [Candidate review revamp](candidate-review-revamp.md) (PRO-332, 2026-10-08): the review screen, Skip and the review passes were removed; Approve and Reject live on the Sourcing results table and card view |
| Owner                    | Shivam Suri                                                                                                                                                                                                                  |
| Tracking                 | [PRO-268 / AF-04](https://linear.app/provena-os/issue/PRO-268/save-skipped-candidates-and-resume-unfinished-review-runs)                                                                                                     |
| Parent                   | [Approval Flow implementation plan](https://linear.app/provena-os/document/approval-flow-implementation-plan-fe9ef1c1b4e9)                                                                                                   |
| Dependencies             | [PRO-266 / PR #552](https://github.com/provena-eng/provena-os/pull/552) and [PRO-267 / PR #554](https://github.com/provena-eng/provena-os/pull/554)                                                                          |
| Working branch           | `codex/pro-268-skip-and-resume-review-runs` — already selected in this checkout                                                                                                                                              |
| Proposed PR base         | `feat/pro-267-reject-reviewed-candidate` while #554 remains open                                                                                                                                                             |
| Verified repository base | `551b19d972e78b4b4fa2cce6fe58cec4b52e1a72`                                                                                                                                                                                   |
| Last verified            | 2026-09-21, America/Toronto                                                                                                                                                                                                  |
| Delivery                 | One complete vertical PR: database, application, web, tests and current-boundary documentation                                                                                                                               |
| Reverification           | Before implementation and after predecessor, review, sourcing or publication changes                                                                                                                                         |

## Outcome

An active Member can Skip a candidate, finish the pending queue, revisit skipped
candidates, leave and resume an older unfinished run. Saved decisions and progress
are shared by Members; each action retains its own actor. The candidate's saved
profile and scoring remain pinned to the selected run.

Skip appends an audited review action and sets the result disposition to
`skipped`. The candidacy remains `surfaced`. Approve and Reject subsequently work
from either `pending` or `skipped`, with their existing effects and safeguards.
Reviewing every skipped candidate once ends the pass, even if every action is
another Skip.

## Research and current evidence

The ticket has no comments. Its original base predates the current review
implementation. GitHub metadata confirms both dependency PRs are open and that
#554's head equalled this checkout's HEAD during research. The existing untracked
`docs/plans/candidate-review.md` and `.codex/` are pre-existing work and remain
untouched.

| Observed behavior at the verified base                                                                                                                                            | Evidence                                                                                                                                                                                                                                                                                     | Consequence                                                                                                                                                                           |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Review already loads whole-run counts and one exact saved profile; results pagination and Exit already carry an explicit run ID.                                                  | [Read migration](../../supabase/migrations/20260921164625_candidate_profile_review_reads.sql), [review loader](../../apps/web/src/features/roles/candidate-review-data.ts), [results loader](../../apps/web/src/features/roles/sourcing-results-data.ts)                                     | Extend these paths. Explicit-run loading is already implemented and needs regression coverage, not a replacement.                                                                     |
| The queue selects only eligible, unsuppressed `pending` results with a surfaced candidacy. Its fallback can wrap to the first target.                                             | [Queue SQL](../../supabase/migrations/20260921164625_candidate_profile_review_reads.sql)                                                                                                                                                                                                     | Add skipped selection and a forward-only skipped cursor.                                                                                                                              |
| Approve and Reject are separate protected functions, sharing a Member-scoped idempotency namespace and compatible locks. Both require expected disposition `pending`.             | [Approve migration](../../supabase/migrations/20260921200113_approve_reviewed_candidate.sql), [Reject migration](../../supabase/migrations/20260921221332_reject_reviewed_candidate.sql)                                                                                                     | Extend the existing command family; preserve signatures and old replay hashes. The umbrella plan's proposed single `review_candidate` function is not the implementation that landed. |
| `skipped` already exists as a result disposition and review action. Only Approve/Reject are covered by the terminal-action unique index.                                          | [Baseline](../../supabase/migrations/20260830020852_create_v1_product_schema_baseline.sql), [Prisma projection](../../packages/database/prisma/schema.prisma)                                                                                                                                | No new pipeline state, queue table or per-Member progress table is needed. Multiple intentional Skip actions are permitted.                                                           |
| Application types, adapter validation, Server Actions and hidden form fields all assume `pending`. Detail availability labels a skipped row already decided.                      | [Application](../../packages/application/src/candidate-review.ts), [adapter](../../packages/database/src/candidate-review-repository.ts), [actions](../../apps/web/src/features/roles/candidate-review-actions.ts), [screen](../../apps/web/src/features/roles/components/review-screen.tsx) | Widen every boundary together; adding only a Skip button would strand deferred candidates.                                                                                            |
| Results show Review only when pending candidates exist. No unfinished-runs list or skipped-pass entry exists.                                                                     | [Results component](../../apps/web/src/features/roles/components/sourcing/sourcing-results.tsx)                                                                                                                                                                                              | Add discoverability, including when the newest run is empty or fully decided.                                                                                                         |
| Explicit-run SQL includes result identity/disposition, but the application/result view drops them.                                                                                | [Sourcing application types](../../packages/application/src/sourcing-run.ts), [result view model](../../apps/web/src/features/roles/sourcing-results-view-model.ts)                                                                                                                          | Carry validated review status through both default and explicit-run result reads where the table displays it.                                                                         |
| Current review totals are persisted; a saved terminal profile can remain visible after the final action.                                                                          | [Screen](../../apps/web/src/features/roles/components/review-screen.tsx), [screen tests](../../apps/web/src/features/roles/components/review-screen.test.tsx)                                                                                                                                | Preserve real totals. Introduce an explicit finish state and retain saved-decision evidence without pretending a skipped-only run is complete.                                        |
| Existing browser coverage traverses 55 profiles and verifies reload, Back, Exit and evidence pinning after a newer search. Real database races already have a dedicated verifier. | [Browser test](../../apps/web/e2e/candidate-review.spec.ts), [concurrency verifier](../../scripts/local/verify-candidate-review-concurrency.ts)                                                                                                                                              | Extend the established fixtures and test lanes.                                                                                                                                       |

The current database architecture's claim that `review_actions` is inactive has
already drifted from Approve/Reject. Update that narrow contract during delivery.
Tests were inspected, not executed, for this plan. Predecessor PR descriptions
are reported evidence, not fresh verification of this ticket.

## Product and navigation decisions

1. **Shared work, attributed actions.** PostgreSQL owns the result's disposition;
   another Member sees the same pending/skipped/decided state. URLs identify a
   browsing position, not ownership of a candidate. No browser storage is needed.
2. **Pending first.** Ordinary Review/Resume starts with pending work. Starting a
   skipped pass is deliberate. A skipped-only run offers Review skipped directly.
3. **Finite skipped passes.** Select in saved `(match_rank, result_id)` order.
   Every successful action advances strictly beyond the current result; never
   fall back to the first skipped result. Starting another pass requires an
   explicit Review skipped action.
4. **Do not freeze a second queue.** Completed runs have a finite saved order.
   A result newly skipped by another Member ahead of the cursor may appear in
   this pass; one behind it waits for a later pass. Terminal decisions always
   remove targets. This guarantees termination without a session table or a
   browser-held array of profiles.
5. **Separate run progress from Ready.** Pending, skipped, approved, rejected and
   unavailable counts cover the entire run. The finish link's Ready count should
   count distinct candidacies from this run still in `cpl_approved`, with copy
   making “from this run” explicit. It must not reuse cumulative approved count
   after publication. Ready retains the existing pipeline meaning; publication
   still applies its own suppression and other eligibility checks.
6. **Reload resolves current work.** If the selected result has since been
   decided or is no longer eligible, select the next eligible target in the same
   run/pass and announce the change. If none remains, show the finish state.
   Invalid or foreign IDs fail closed rather than silently switching runs.
7. **Saved success survives navigation failure.** On a lost response, retry the
   exact request key and evidence. Once a write is confirmed, failure to load the
   next candidate is “Saved; reload to continue,” never a failed-save claim.

Proposed route contract, to finalize in the typed query helper:

```text
/roles/<roleId>/review?run=<runId>&pass=pending&candidate=<resultId>
/roles/<roleId>/review?run=<runId>&pass=skipped&after=<lastTraversedResultId>&candidate=<resultId>
/roles/<roleId>/review?run=<runId>&pass=skipped&after=<lastTraversedResultId>
/roles/<roleId>/sourcing?run=<runId>
```

The third form can represent an exhausted skipped pass; it must not restart at
the beginning on refresh. Resolve the `after` result's ordering tuple in the
authorized run, including when that anchor is now terminal. Missing `pass`
defaults to pending for existing links. Duplicate, malformed or incompatible
query parameters are refused. Pass/cursor values control navigation only and
cannot authorize a decision or supply trusted rank/evidence values.

Keep browsing Previous/Next separate from Skip: navigation alone writes nothing.
Within a skipped pass, browsing must not move the processed lower bound backwards.
Previously traversed profiles may be inspected read-only; a new pass is the
explicit way to act on them again. Canonical next/finish links retain the bound.

## Implementation order

These are steps within one deliverable, not separately shippable layer-only PRs.

### 1. Extend the protected decision contract

Create an additive migration with the repository wrapper:
`pnpm db:migration:new -- skip_and_resume_candidate_review`.

- Add a narrow `private.skip_reviewed_candidate` alongside the existing Approve
  and Reject functions, following their protected command contract. Avoid a
  generic pipeline override or a broad refactor of the two working commands.
- Accept the exact Role/run/result/candidacy/profile/strategy IDs, expected
  candidacy lock version, expected disposition (`pending` or `skipped`), request
  key and correlation ID. Derive the Member/auth-user pair at the server boundary.
- Keep current admission: active Member and Company/Role, approved current Role
  Brain, completed `crust_search` run, eligible linked result, surfaced candidacy,
  exact evidence association and current suppression checks.
- Preserve the existing relative lock order: Member, Company, Role, idempotency,
  Brain, run, Person, sorted contact-safety subjects, candidacy, result. Recheck
  expected state/disposition and immutable associations after waiting for locks.
- Reuse `candidate-review-approve:<memberId>` for cross-action key collisions.
  Skip hashes include an explicit action discriminator. Do not change existing
  Approve or Reject hashes: old committed requests must still replay. Exact
  replay returns the original receipt before mutable write-admission checks,
  under current authorization, and never reapplies `skipped` over a later decision.
- Atomically append `review_actions(action = skip)`, update disposition and
  `reviewed_at`, append IDs-only audit evidence, and complete the permanent
  idempotency receipt. Do not call `transition_candidate`, increment the candidacy
  lock solely for Skip, or create feedback, membership, enrichment or outbox work.
- Give Skip its own typed receipt: review/audit IDs, actor/time, exact evidence
  IDs and unchanged candidacy lock. It has no fabricated state-event or feedback ID.
- An intentional second Skip uses a new key and appends another action while
  keeping disposition skipped. Exact retry adds nothing. Multiple reviewers may
  each deliberately defer an already-skipped row; progress still counts one row,
  not the number of Skip actions.
- Widen Approve/Reject admission to `pending | skipped`; retain equality against
  the submitted expected disposition. If Skip wins a race from pending, the old
  terminal request conflicts and must be refreshed before resubmission. If a
  terminal decision wins, Skip cannot restore surfaced/skipped state.

Add the application method/outcome, repository input/receipt validation, public
exports and database facade wiring in the existing candidate-review modules.

### 2. Extend queue reads and add unfinished-run discovery

- Extend the queue read with explicit pass/cursor inputs and an explicit exhausted
  outcome. Preserve the old SQL signature through a compatibility wrapper or
  overload if the new signature differs; old application builds must remain valid.
- Compute counts in one run-wide query independently of the results page and
  profile read. Pending/skipped action counts must include only currently
  reviewable candidates. Nonterminal rows that become suppressed, lose a valid
  candidacy association or leave surfaced move into the unavailable projection;
  their stored historical disposition is not rewritten. Approved/rejected remain
  historical review totals. Define these buckets so each stored row is counted
  exactly once; repeated Skip cannot inflate counts.
- Update detail availability to admit skipped candidates without treating Skip
  as a terminal decision. Keep terminal `decision` separate from optional latest
  Skip attribution, and preserve result-pinned profile/evaluation joins.
- Add a protected, Role-scoped `load_unfinished_candidate_review_runs` read for
  completed runs with actionable pending or skipped work. Return a bounded page
  of run IDs/numbers, completion dates, whole-run counts and an entry target;
  use keyset pagination and an explicit “more” affordance so old runs cannot be
  hidden behind a fixed cap. Return summaries, not full candidate profiles.
- Reuse the existing explicit-run results reader. With no run parameter, retain
  its current newest completed/evaluating-run behavior; review still requires
  completed status. Keep run IDs in results pagination and Exit links.
- Extend default and explicit-run results payloads, application decoding and
  view models consistently if displaying per-row review status. The table's
  stored sourcing eligibility and current review disposition are separate facts.
- Inspect query plans on representative multi-run fixtures. Existing
  `(sourcing_run_id, match_rank)` and Role/run indexes are starting points; add
  an index only if the new access pattern needs it. Never fetch a full run's
  profiles just to calculate counts or a next target.

### 3. Wire Server Actions and resumable navigation

- Add the strict Skip Server Action; update Approve/Reject forms and validation
  to submit the viewed `pending` or `skipped` value rather than a literal pending.
- Extend `scoped-review-query.ts` with typed pass/cursor parsing and a shared URL
  builder. Use it for entry, pagination, actions, reload recovery and finish links
  so a skipped decision cannot redirect back into the pending queue accidentally.
- Keep navigation context separate from the immutable mutation payload and
  replay hash. Do not permit arbitrary redirect destinations.
- After confirmed save/replay, reload the same run/pass, advance its cursor and
  revalidate relevant Role data before redirecting. Preserve successful-save
  outcomes if refreshing counts, navigation or handle cleanup fails.
- Update the page/loader to canonicalize a stale selected candidate to the next
  target, bounded by the active pass. Keep summary and detail failures distinct;
  an unavailable read never means zero remaining. A later race is still fenced
  by the command's expected state, not by trusting page-render admission.
- Preserve terminal decision details and rejection reasons for audit display.
  At the end, show the finish state as primary content and retain a read-only
  saved-decision confirmation when there is an authorized last-action anchor.
  Update predecessor tests that currently expect only the final profile card.

### 4. Complete the UI and discoverability

- Add a clearly separated Skip button beside Approve/Reject, sharing the
  existing pending lock across all actions and navigation. Advance only after
  confirmation. Announce saved Skip/conflict and focus the next profile heading
  or finish heading. Keep retry identity stable while an outcome is uncertain.
- Add a compact unfinished-runs region to Sourcing with Resume/Review skipped
  and View results links. Load it independently so results, profile or current
  strategy read failure does not conceal older saved work. The current
  `SourcingScreen` early return must not swallow this region.
- Show whole-run review totals below results, with entry for pending and
  skipped-only runs. A newly completed search must not redirect an open review.
- Render distinct states: empty run; no eligible review targets; pending pass
  complete with deferred work; skipped pass exhausted with deferred work still
  present; all decided; read unavailable. If fresh pending work remains behind
  a browsing position, offer Resume pending instead of claiming completion.
- Finish offers Review skipped (N) when applicable, Go to Outreach with current
  Ready count from this run, and Exit to this run's sourcing results. A fully
  skipped run stays unfinished. The Outreach link is navigation; publication
  remains explicit in the existing selector.
- Use existing Button, Alert, Empty and other product primitives, semantic styles,
  and `apps/web/messages/en.json`. Verify keyboard focus, status announcements,
  disabled states, desktop and 320 px reflow. Audit affected review progress for
  leftover fixture totals without expanding into the fixture-backed Candidates tab.

## Validation matrix

| Layer                      | Required proof                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| pgTAP                      | First Skip writes one action/audit/receipt and changes only review disposition/time; candidacy stays surfaced and absent from Ready. Exact retry and cross-action key reuse behave correctly. Repeat Skip counts once. Late failure rolls the whole write back. Approve/Reject from skipped preserve existing evidence and rejection feedback guarantees. Direct unauthorized, foreign-run, stale-state, inactive lifecycle, unapproved Brain and suppression requests fail closed. |
| Queue/read SQL             | Mixed 55+ and 500-row runs count beyond page one; pending excludes skipped; skipped order and cursor remain stable; last re-Skip ends the pass; terminal anchors remain valid cursor references; stale skipped state is unavailable rather than actionable; empty/all-decided/skipped-only differ; older-run pagination and authorization work; Ready count changes after publication.                                                                                              |
| Real database concurrency  | Extend the existing verifier using observed lock waits: Skip vs Approve and Skip vs Reject in both winner orders; same-key Skip replay; competing pending Skips; re-Skip vs terminal action; suppression/lifecycle races. Assert no deadlock, no restored terminal candidate, no duplicate terminal event, correct feedback count and no side-effect residue.                                                                                                                       |
| Application/adapter/action | Runtime validation of disposition, actor/IDs, queue mode/cursor and receipts; old approval/rejection replay contracts; no fake state-event ID; exact retry on uncertain writes; saved-but-navigation-unavailable; run/pass preserved through every action; malformed and foreign URL parameters.                                                                                                                                                                                    |
| Components/routes          | Pending lock disables all controls; Skip retry; saved/conflict focus; automatic stale selection recovery; rejection after Skip; finite finish-state navigation; real counts after detail failure; unavailable discovery independent of results; current and older run links.                                                                                                                                                                                                        |
| Browser                    | Real Server Actions with synthetic persisted fixtures: Skip → refresh → Exit → resume; finish pending → Review skipped → re-Skip every row → finish → refresh without loop; Approve/Reject skipped rows; another Member decides the open candidate; newer run finishes while old review stays pinned; discover and resume older run; 50+ rows and page-two counts; no Ready/enrichment/sending footprint from Skip; desktop/320 px axe and focus checks.                            |

Extend [candidate-review SQL tests](../../supabase/tests/156_candidate_profile_review.test.sql),
[rejection tests](../../supabase/tests/157_candidate_rejection.test.sql), the
candidate-review application/adapter/web suites and
[the browser journey](../../apps/web/e2e/candidate-review.spec.ts). A dedicated
Skip SQL/browser file may keep the growing suites readable. The race verifier
already runs in `check:foundation` and Database CI; preserve that integration.

Run focused tests during implementation, then the repository gates in order:

1. `pnpm check:foundation` — includes `pnpm check`, database tests, real races,
   drift, recovery and integration checks in the required sequence.
2. `pnpm local:setup` — restore the local runtime after foundation recovery work.
3. `pnpm test:e2e` — required full browser gate; inspect affected viewports.
4. `git diff --check`; document exact results and any remaining gaps.

Use Node 24.19.0 and pnpm 11.24.0. These database/browser commands mutate shared
disposable local state and must run serially after target verification. They
are planned validation, not commands executed during this planning task.

PR #554 reports two predecessor gaps: a failing auth-config contract test and a
provider-free browser preflight blocked by an existing Inngest listener. Recheck
both when implementing. Do not assume the old environment still fails, bypass
the guard, stop another task's process or count unexecuted tests as passing.

## Compatibility, scope and recovery

- Keep the PR stacked on #554 while it is open. Recheck its head before coding;
  rebase and reverify if a predecessor changes. No PR or external comment is
  created by this planning task.
- Apply the additive migration before the new web build. Advance
  `MAX_SCHEMA_REVISION` and `WEB_MIN_SCHEMA_REVISION`, preserve the applicable
  database compatibility and worker floors, and update revision-bound tests and
  hosted-provisioning inventory. Preserve legacy function signatures/JSON fields
  where old builds depend on them. Review Prisma projection/drift and backup
  coverage; existing ledgers already own the durable data. No backfill is expected.
- Existing old web builds may hide skipped-only work; rollback can therefore
  temporarily remove its UI reachability. Retain all Skip/decision/audit/receipt
  records and fix forward. Never reset skipped rows to pending or reverse a
  terminal pipeline transition as a rollback shortcut.
- Update narrow current-state statements in AGENTS, README, PRD V1-SCR-7/8 and
  DATABASE_ARCHITECTURE, plus relevant persistence documentation if signatures
  change. Keep bulk decisions and deferred profile/provider capabilities separate.
- PRO-270 continues to own the broader completion-to-Publish journey; this
  ticket supplies its required finish link/count and preserves existing Publish.
  PRO-271 owns integrated initiative acceptance, but this ticket must independently
  prove its own Skip/resume journey.
- No new provider worker, paid enrichment, sending gate, generic Undo, backward
  pipeline transition, candidate import or full Candidates-tab activation.

## Planning evidence and remaining decisions

All recommendations above are implementable from the current code. No product
clarification blocks starting. The proposed pass query names and SQL overload
shape can be finalized during implementation while preserving the stated behavior.
The Ready label is explicitly scoped to this run; change it to a Role-wide total
only with matching copy and tests, never by relabelling approved count.

The planning phase read Linear, its parent document, predecessor PR metadata,
relevant contracts, source and tests. The implementation and current validation
evidence are recorded below; no hosted system was changed.

## Implementation and validation record — 2026-09-21

Implemented on `codex/pro-268-skip-and-resume-review-runs` above the exact
predecessor head. Migration `20260922004517` adds the protected Skip command,
pass-aware queue overload, unfinished-run discovery and detail attribution while
preserving the five-argument queue wrapper and the existing Approve/Reject
request hashes. The application, database and web layers now carry the pass and
cursor contract, use one canonical URL builder, preserve a stable Skip retry
identity, recover stale selections without lowering a skipped cursor, and retain
the last terminal profile below an exhausted pass's focused finish state.
Sourcing independently loads bounded unfinished-run summaries and exposes exact
pending/skipped entry and pinned-results links.

Validation completed with Node 24.19.0 and pnpm 11.24.0:

- `pnpm local:setup` applied every migration through `20260922004517` and
  completed local provisioning (`/tmp/pro-268-local-setup.log`).
- `pnpm db:test` passed 113 files and 5,591 assertions. The new pgTAP file has
  41 direct assertions across authority refusals, write effects, replay and
  cross-action identity, Approve/Reject after Skip, whole-run buckets, finite
  cursors, stale-selection recovery, detail attribution, discovery and the
  legacy queue wrapper (`/tmp/pro-268-db-test.log`).
- The database candidate-review adapter suite passed 158 tests
  (`/tmp/pro-268-db-adapter.log`). Focused review action/data/query/component and
  unfinished-run component suites passed 97 tests
  (`/tmp/pro-268-web-focused.log`).
- `pnpm test:candidate-review-concurrency --confirm-disposable-local` passed
  observed lock waits for same-key and competing Skips, both Skip/Approve winner
  orders, Skip/Reject, re-Skip/terminal, Role lifecycle and suppression races,
  with exact residue counts (`/tmp/pro-268-concurrency.log`).
- Script, application, database, web and workflows type checks passed. Web and
  repository lint passed, including migration authority, schema compatibility,
  dependency boundaries, catalog qualification and environment access
  (`/tmp/pro-268-typecheck-scripts.log`, `/tmp/pro-268-typecheck-web.log`,
  `/tmp/pro-268-workflows-typecheck.log`, `/tmp/pro-268-lint.log`). The
  provider-free production web build passed (`/tmp/pro-268-build-web.log`).
- `pnpm check:foundation` was attempted and exposed task-caused lint and test
  mock errors, which were fixed. The final `pnpm check` passed deterministic
  generation, formatting, lint and all workspace type checks, then stopped at
  the unchanged predecessor auth-config contract: the test expects five Auth
  TOML sections while current configuration also contains `auth.external.google`.
  This was the sole failure among 1,435 script tests and blocks foundation's
  prerequisite check; its later recovery and integration stages remain unrun
  (`/tmp/pro-268-check-foundation.log`, `/tmp/pro-268-check.log`).
- The required `pnpm test:e2e` stops at its provider-free guard because a
  pre-existing process owns a protected test port; the Member-empty preflight
  passes when run independently. No listener was stopped
  (`/tmp/pro-268-e2e-gate.log`,
  `/tmp/pro-268-browser-preflight.log`). A direct Playwright execution performed
  before that guard check is diagnostic only: its new persisted journey passed
  and produced `/tmp/pro-268-review-pending.png` and
  `/tmp/pro-268-review-skipped-pass-finished.png`. Both images were inspected at
  desktop and 320 px with no material clipping or overlap, but they are not
  counted as release-gate evidence.
- `git diff --check` passed. No hosted/provider configuration or deployment was
  changed. CI was not inspected.
