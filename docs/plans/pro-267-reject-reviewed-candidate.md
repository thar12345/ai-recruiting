# PRO-267: Reject a reviewed candidate with saved feedback

| Field                    | Value                                                                                                                                               |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Status                   | Implemented; focused checks pass; foundation and browser limitations recorded                                                                       |
| Owner                    | Shivam Suri                                                                                                                                         |
| Tracking                 | [PRO-267 / AF-03](https://linear.app/provena-os/issue/PRO-267/reject-a-candidate-with-a-required-reason-and-saved-feedback)                         |
| Parent                   | [Approval Flow implementation plan](https://linear.app/provena-os/document/approval-flow-implementation-plan-fe9ef1c1b4e9)                          |
| Dependency               | [PRO-266 / PR #552](https://github.com/provena-eng/provena-os/pull/552), on [PRO-265 / PR #551](https://github.com/provena-eng/provena-os/pull/551) |
| Working branch           | `feat/pro-267-reject-reviewed-candidate`                                                                                                            |
| PR base                  | `feat/pro-266-approve-candidate-ready-pool` while #552 is open                                                                                      |
| Verified repository base | `88c2a241f99bc8dfe249d9946c5699104922f374` — local HEAD and #552's remote head                                                                      |
| Last verified            | `2026-09-21`                                                                                                                                        |
| Delivery                 | One complete vertical PR, with database, application, UI and tests together                                                                         |
| Reverification           | After changes to #552 or the review, Brain, suppression or publication contracts                                                                    |

## Outcome

On a saved candidate profile, an active Member presses **Reject**, then a
standard or Role Brain reason. That second click saves the rejection and
advances. A custom reason uses **Save & next**. Cancel before submission writes
nothing. Failures retain the card and reason; a successful save remains successful
even if loading the next candidate fails.

One transaction records `cpl_rejection` feedback, its linked Review Action,
`surfaced → cpl_rejected`, the result's `rejected` disposition, audit evidence and
a permanent replay receipt. The decision affects only this Role's candidacy.
It creates no suppression, publication, enrichment, provider or AI work.

## Research and predecessor findings

Read the ticket and linked implementation document, both predecessor PRs'
descriptions, changed-file lists and review/comment history, and the current
implementation and tests at the verified base. PRO-267 has no comments; neither
predecessor had submitted reviews or inline review comments at inspection.

- **#551 supplies the read path:** completed-run entry, whole-run counts,
  stable navigation and exact result-pinned profile/scoring evidence. Its head
  is `e6d182eac2f8e17905bd544a75ac6f5ac72f24c4`. Database CI passed; application
  CI failed. #552 documents and includes the Settings fixture isolation fix
  for the preceding browser failures. Preserve #551's explicit wait for
  approval/Run POST completion when extending browser fixtures.
- **#552 supplies the decision path:** protected approval, current authorization
  and safety checks, immutable review/event/audit evidence, permanent receipts,
  advance-after-save UI and deterministic database races. Its current-head
  [Database workflow](https://github.com/provena-eng/provena-os/actions/runs/35656625069)
  passed at inspection; [CI](https://github.com/provena-eng/provena-os/actions/runs/35656625063)
  was still running. Its PR reports passing focused approval, Ready-selector
  and concurrency tests. Those are predecessor evidence, not PRO-267 results.
- Both PRs remain open. This checkout already includes their implementation;
  do not rebuild the profile browser or Ready pool. Recheck upstream heads
  before implementation and retarget/rebase only when the stack changes.
- The existing untracked `docs/plans/candidate-review.md` describes the older
  initiative base and still says implementation has not started. Preserve it
  and `.codex/`; the checked code and predecessor PRs establish current state.

| Evidence at the predecessor base                                                                                                                                                                                                                             | Consequence                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| [Approval SQL](../../supabase/migrations/20260921200113_approve_reviewed_candidate.sql) binds Role/run/result/candidacy/profile/strategy, checks versions under locks, and calls the protected transition.                                                   | Extend this decision contract; avoid a generic pipeline mutation endpoint.                                          |
| [Application types](../../packages/application/src/candidate-review.ts) and [repository](../../packages/database/src/candidate-review-repository.ts) expose approval only, although stored decisions already allow `reject`.                                 | Add rejection inputs/outcomes, reason options and stored reason decoding.                                           |
| [Review screen](../../apps/web/src/features/roles/components/review-screen.tsx) has a real Approve form and a saved-rejection label, but no reason picker.                                                                                                   | The ticket's linked fixture picker was removed by #551; build on the current screen, not that historical component. |
| [Baseline](../../supabase/migrations/20260830020852_create_v1_product_schema_baseline.sql) already provides `feedback_events`, `review_actions.feedback_event_id`, one terminal action per result, composite associations and reason checks.                 | Reuse these ledgers; no new queue, state enum or feedback table is expected.                                        |
| [Pipeline domain](../../packages/domain/src/candidate-pipeline.ts) already permits `surfaced → cpl_rejected` and requires a reason.                                                                                                                          | Pass a validated human-readable reason to `private.transition_candidate`; never update pipeline state directly.     |
| [Queue SQL](../../supabase/migrations/20260921164625_candidate_profile_review_reads.sql) already counts `rejected` and excludes terminal results from pending navigation.                                                                                    | Preserve queue semantics and verify rejection updates them correctly.                                               |
| [Triage reason validation](../../packages/domain/src/triage/decline-chips.ts) and [dialog](../../apps/web/src/features/triage/components/closing-decision-dialog.tsx) provide adjacent patterns, but use different standards and an extra confirmation step. | Reuse validation/accessibility ideas, not its reason list or interaction wholesale.                                 |

## Product decisions for this slice

1. **Use the five review standards from PRD V1-REV-6:** too senior, too junior,
   wrong industry, tenure too long, already done this exact role. Assign stable
   machine codes and localized labels. Do not silently substitute Triage's
   location/compensation/general-fit list. Unifying Triage is outside this ticket.
2. **Offer this Role's current approved Brain anti-patterns**, in stored order.
   Return item ID, stable key, version ID and exact display text. They are
   available reasons, not automated claims that this profile violates them.
   The run's profile and scoring remain pinned to their historical sources.
3. **Snapshot the selected reason.** Store source kind, source identity/version
   and text as shown, plus optional custom text. Later Brain edits or label
   changes cannot rewrite historical feedback. Validate standard labels against
   a versioned catalog and Brain labels against the stored item; never trust
   arbitrary browser text as a canonical quick-pick reason.
4. **Require a valid reason at every boundary.** Accept one quick pick, custom
   text, or a quick pick with an optional note already entered. Use an explicit
   2,000-character custom-text limit, consistent across browser, server and SQL;
   reject overlong input instead of truncating it. Test whitespace-only input,
   including tabs/newlines and Unicode edge cases, across validators.
5. **Reject stale Brain choices explicitly.** For a new write, the selected
   Brain version must still be current and approved. If it changed, keep the
   typed note, reload the choices and require a deliberate selection. An exact
   replay of an already committed decision returns its original receipt before
   revalidating mutable Brain/lifecycle conditions, subject to current read
   authorization.
6. **Retain the existing queue/admission boundary:** active Member and
   Company/Role, approved current Brain, completed `crust_search` run, eligible
   linked pending result, surfaced candidacy and matching evidence/version.
   Keep currently suppressed results outside this review flow as they are
   today. Rejection itself must not add, remove or broaden suppression.
7. **Keep this ticket bounded.** Skip/revisit belongs to PRO-268, profile depth
   to PRO-269, completion-to-Publish handoff to PRO-270 and broader journey
   acceptance to PRO-271. No bulk decisions, Undo, automatic strategy learning
   or provider gates are added.

## Implementation order

These are steps within one PR, not separate layer-only releases.

### 1. Define reasons and extend the protected detail read

Add a small framework-free review-reason module in `packages/domain`, with
stable codes, bounded input validation and conformance tests. Keep all interface
copy in `apps/web/messages/en.json`; test catalog/code/SQL parity. The persisted
quick-pick text is historical evidence, so read it back from the feedback
snapshot rather than translating a stored code using today's label.

Extend `private.load_candidate_review_detail`, `CandidateReviewDetail` and its
strict repository decoder with rejection availability, reason options and the
existing terminal decision's saved feedback. Load options within the same
protected Role scope. Include the exact Brain version with its items so a
concurrent edit cannot produce a mixed option set. Preserve existing JSON fields
and read signatures for compatibility with #552.

Extend the saved-decision read to return the linked feedback ID, source and
reason text, along with actor/time. An explicitly selected rejected candidate,
including the last result of a run, should explain the recorded rejection after
reload. Keep queue/count failures separate from profile-detail failures, and
do not return an arbitrary feedback row for the same Person.

### 2. Add the atomic rejection path without breaking approval

The additive migration
`20260921221332_reject_reviewed_candidate.sql` adds a narrow
`private.reject_reviewed_candidate` command and extends the detail reader.
The final implementation keeps `private.approve_reviewed_candidate` unchanged
instead of extracting the originally proposed shared transaction helper. It
matches approval's admission and lock ordering, with both winner orders tested
through actual concurrent connections. Only the new narrow command is granted
to `provena_web`.

This preserves #552's exact approval response, signature, hash and legacy replay
contract. Reject uses the existing `candidate-review-approve:` Member namespace
so approval and rejection cannot reuse one key for different decisions. Its
request identity includes
the action and full reason input; reuse of a key with a changed target, action,
reason or expected version conflicts. Test compatibility with receipts created
through the old approval contract, including an in-flight old-web request.

Within the transaction:

1. Validate the active Member/auth-user pair and current Role read scope.
   Resolve exact receipt replay before new-write lifecycle checks.
2. Preserve the existing relative lock order: Member → Company → Role →
   idempotency record → Role Brain → run → Person → ordered contact-safety
   subjects → candidacy → result. Do not lock a result ahead of its candidacy.
3. Recheck the complete Role/run/result/candidacy/profile/strategy association,
   current lifecycle, completion, eligibility, pipeline state, lock version,
   disposition and suppression after waits. Validate the reason's source
   against the locked current approved Brain or the supported standard catalog.
4. Allocate the review ID and append Member-actored `cpl_rejection` feedback
   with Company, Role, candidacy, the run's strategy and the reason snapshot.
   Link its source to that review action. Insert the rejecting Review Action
   with `feedback_event_id` referencing that exact feedback/candidacy pair.
5. Call `private.transition_candidate` for `cpl_rejected`, with the review
   action as source and the validated reason. Preserve profile/strategy/result
   IDs in evidence metadata. Update only this result's review disposition/time.
6. Append `candidate_review.rejected` audit evidence and complete the permanent
   receipt with feedback/review/state-event/audit IDs, actor, time, resulting
   lock and exact target evidence. Operational logs/audit metadata carry IDs,
   not the custom feedback body.

Every write commits or rolls back together. Controlled refusals leave no new
review, feedback, event, audit, processing receipt or safety-subject residue.
Retain append-only constraints, the reject-feedback requirement, the composite
association and terminal uniqueness; prove them with pgTAP. No new table or
backfill is anticipated.

### 3. Wire typed application and Server Action boundaries

Extend `CandidateReviewPort` with `rejectReviewedCandidate`, its command,
receipt and closed outcomes. Carry bigint locks as validated decimal strings.
Update the repository, database client composition and public package exports.
Strictly validate inputs and SQL output associations, including the feedback
ID and action; unknown outcomes or malformed receipts fail closed.

Add `rejectReviewedCandidateAction` in the existing
`candidate-review-actions.ts`. Derive the actor from `requireActiveMember`,
reject unknown/duplicate form fields and validate the reason discriminator and
its allowed fields. The server and SQL resolve source ownership/text; posted
candidate names, actor IDs or arbitrary Brain items have no authority.

Map missing/overlong/invalid reasons, stale reason choices, state conflicts,
authorization loss and uncertain failures distinctly. On a competing terminal
decision, perform a fresh authorized read and show whether it was approved or
rejected, with saved reason when available. Apply this conflict behavior to
Approve as well, since either action can lose the race.

After `rejected` or exact replay, invalidate the Role layout and reload the same
run's next pending result using the existing queue contract. A failed next-read
returns **Rejection recorded; reload to continue**, not a failed write. At the
end of the run, retain the selected saved-decision URL and existing navigation.

### 4. Add the two-click picker to the real profile card

Compose existing Dialog, Button, Field, Textarea and Alert primitives in a small
feature-owned rejection component. Retain the full profile layout and put
Reject beside Approve. Skip remains absent until its implementation lands.

- Reject opens a compact reason picker with standard and Role Brain groups.
  Each quick pick is a submit action: the second click saves immediately.
  These are action buttons, not toggles requiring another confirmation.
- Custom text submits only through **Save & next**, disabled when no valid
  reason exists. If a note was already entered before a quick pick, include it
  with the chosen reason rather than discard it.
- Cancel/Escape before submission closes the picker and returns focus to
  Reject without invoking a Server Action. Opening/closing is read-only.
- While saving, disable both decision actions and existing Previous/Next/Exit
  navigation, prevent duplicate submit, and retain the current profile.
- Freeze the exact submitted payload and key for uncertain-response retry.
  Preserve the note and selected reason. Do not silently issue an edited or
  opposite decision while the previous outcome is unknown; resolve it with an
  exact retry or authoritative reload first. A definite validation refusal can
  be corrected as a new intent. Do not describe cancellation after submission
  as undoing a possibly committed decision.
- Announce saving/errors/recorded decisions accessibly. Focus enters the picker,
  returns on cancel and moves to the next candidate heading after confirmed
  navigation. Ensure 320px reflow with long Brain reasons and errors.

Keep the existing approval tests while updating the shared decision UI. Do not
restore the old fixture picker or its simulated advancement.

## Validation matrix

| Layer                         | Required evidence                                                                                                                                                                                                                                                                                                                     |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Domain and adapter            | Empty/whitespace, unknown codes, foreign/malformed item IDs, overlong text and mismatched source text fail. Standard/Brain/custom reasons normalize consistently. Receipt associations and lossless versions decode strictly.                                                                                                         |
| pgTAP success                 | Through `provena_web`, one rejection creates exactly one linked feedback/action/transition/audit/receipt with matching actor/time/evidence and the exact reason snapshot. Disposition/counts agree.                                                                                                                                   |
| pgTAP refusal and replay      | Inactive actor/Company/Role, unfinished run, cross-Role evidence, stale candidacy, nonpending/ineligible/suppressed result, unapproved Brain and stale/foreign reason fail without residue. Exact replay is identical; changed payload/key semantics and legacy approval receipts are tested.                                         |
| Rollback                      | Inject late failures after feedback insertion and transition/audit writes. Verify all ledgers, projections, versions and receipts roll back together; existing check/FK/terminal constraints remain effective.                                                                                                                        |
| Real concurrency              | Extend `scripts/local/verify-candidate-review-concurrency.ts`: Approve vs Reject in both winner orders; same-key Reject vs Reject; different reviewers/reasons; rejection vs Role/Member/Brain changes. Observe actual lock waits, assert one terminal winner, one feedback only when Reject wins, no orphan writes and no deadlocks. |
| Role and publication boundary | The same Person's candidacy on another Role remains unchanged. Actual `private.load_ready_pool` excludes the rejected candidacy, and a direct Publish request cannot admit it. Company suppression, publication/membership/enrichment/outbox/provider deltas stay zero.                                                               |
| Server Action and component   | Strict direct POSTs; two-click quick pick; explicit custom submission; no-write cancel; no optimistic advance; preserved note/key on uncertain failure; truthful competing decision; confirmed save with failed navigation; final-candidate reload.                                                                                   |
| Persisted browser             | Extend the provider-free review/approval journeys using real Server Actions and database assertions. Cover standards, Brain and custom text, cancel, retry/conflict, counts and reload, Ready exclusion, keyboard focus, accessibility and 320px layouts. Preserve run pinning and beyond-50-result coverage.                         |

Primary existing test locations are
`supabase/tests/156_candidate_profile_review.test.sql`,
`packages/database/test/candidate-review-repository.test.ts`,
`apps/web/src/features/roles/candidate-review-actions.test.ts`,
`apps/web/src/features/roles/components/review-screen.test.tsx`,
`apps/web/e2e/candidate-review.spec.ts`, and the persisted approval journey in
`apps/web/e2e/sourcing-run.spec.ts`. Add focused reason-domain tests. The existing
concurrency command already runs in both foundation and Database CI; preserve
their parity if the invocation changes.

Run focused package/SQL/concurrency checks during implementation, then:

1. `pnpm check:foundation` — includes `pnpm check`, pgTAP, concurrency, drift,
   recovery and integration in the checked order.
2. `pnpm local:setup`, then `pnpm test:e2e` after foundation/recovery.
3. Inspect the affected desktop/320px states and run `git diff --check`.
   The user explicitly requested publication without checking CI; do not poll
   `CI` or `Database` after pushing this PR.

Use Node `24.19.0` and pnpm `11.24.0`; the inspected shell defaults to Node 20.
Serialize local resets/browser/database work and preserve other process owners.
Predecessor reports of occupied Inngest ports are historical blockers to recheck,
not permission to bypass preflight or credit tests that did not run.

## Compatibility, documentation and recovery

- Apply the additive migration before the new web build. Advance the checked
  schema maximum and web minimum; preserve the worker and database compatibility
  floor where the change remains additive. Update privilege, readiness,
  provisioning and revision-bound fixtures as #552 does. Verify Prisma drift
  and generation; do not invent projection changes for functions-only DDL.
- Reused review/feedback/event ledgers already have backup ownership. Verify
  that the new structured reason uses those existing classifications.
- Update `AGENTS.md`, `README.md`, the relevant PRD status and database contract
  to say rejection and its feedback are persisted. Keep Skip, completion
  handoff, the fixture Candidates tab and automatic learning explicitly scoped
  to their existing status. Record actual validation in this plan.
- Rollback means returning to #552's approval-only web UI while retaining the
  additive migration, compatible approval command and recorded rejections.
  Fix data behavior forward; never delete feedback/receipts, rewind candidacies
  or reintroduce fixture decisions.

## Completion and evidence

The implementation and focused tests cover required reasons, saved feedback,
approval compatibility, one terminal winner, source-independent historical
feedback, and Ready/Publish exclusion. Browser acceptance and the uncompleted
foundation phases remain unverified for the reasons below. PRO-268 can extend
the same review boundary with Skip.

Implementation was delegated to GPT-5.6 Sol with high reasoning effort as
requested. The vertical change includes the protected SQL command and read,
domain reason validation, application and database adapters, strict Server
Action, two-click dialog, stored feedback rendering, and local regression tests.

Local verification reported so far:

- Reason-domain suite: 12/12 passed.
- Database candidate-review repository and schema compatibility: 166/166 passed.
- Database typecheck, including Prisma generation: passed.
- Web action and screen suites: 63/63 passed again after the UI lint fixes.
- `pnpm local:setup`: passed; applied migrations through `20260921221332`,
  seeded the disposable database, restarted containers and verified runtime access.
- `supabase/tests/157_candidate_rejection.test.sql`: all 46 assertions passed,
  including atomic writes, all reason kinds, replay/conflicts, stale Brain
  choices, Ready/Publish exclusion, other-Role isolation and late-failure rollback.
- `pnpm db:test`: 112 files and 5,550 assertions passed, including the new
  rejection suite.
- Web typecheck passed with the persisted rejection browser journey included.
- `pnpm test:e2e`: blocked before Playwright by the provider-free port preflight.
  Port 8288 is occupied by `provena-inngest-dev-15049`, created at
  `2026-09-21T15:24:13Z` before this task. The existing container was left running;
  no browser assertions or new screenshots are credited for this attempt.
- `pnpm test:candidate-review-concurrency --confirm-disposable-local`: passed,
  including observed lock waits, both Approve/Reject winner orders, same-key
  rejection replay and competing reviewer/reason decisions.
- `pnpm check:foundation`: formatting, lint, architecture, schema checks and
  recursive typechecks passed. It then stopped in `pnpm test:scripts` with
  1,434/1,435 passing: `scripts/database/auth-config-contract.test.ts` expects a
  section list that omits the existing `auth.external.google` section in
  `supabase/config.toml`. Both files are unchanged from #552's head `88c2a241`.
  Later foundation phases, including builds, recovery and integration, were
  not reached; independent pgTAP and candidate-race results are recorded above.
- Documentation passed Prettier; all ten local links in this plan resolved.
  `git diff --check` passed.

The [visual-evidence note](pro-267-visuals/README.md) identifies the predecessor
screenshots as before-only evidence and records the missing after images.

The PR is to be pushed with `gh stack` on #552, preserving #551 → #552 →
PRO-267. Current PR CI is intentionally unchecked at the user's request.
Existing unrelated `.codex/` and `docs/plans/candidate-review.md` remain untouched.
