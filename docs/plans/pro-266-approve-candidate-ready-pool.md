# PRO-266: Approve a reviewed candidate into Ready

| Field                    | Value                                                                                                                      |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| Status                   | `Implemented` — scoped checks passed; full workflow validation tracked in the delivery PR                                  |
| Owner                    | Shivam Suri                                                                                                                |
| Tracking                 | [PRO-266 / AF-02](https://linear.app/provena-os/issue/PRO-266/approve-a-reviewed-candidate-into-the-persisted-ready-pool)  |
| Parent                   | [Approval Flow implementation plan](https://linear.app/provena-os/document/approval-flow-implementation-plan-fe9ef1c1b4e9) |
| Dependency               | [PRO-265 / PR #551](https://github.com/provena-eng/provena-os/pull/551)                                                    |
| Working branch           | `feat/pro-266-approve-candidate-ready-pool`                                                                                |
| Verified repository base | `e6d182eac2f8e17905bd544a75ac6f5ac72f24c4` — exactly PR #551's head at inspection                                          |
| Last verified            | `2026-09-21`                                                                                                               |
| Delivery                 | One vertical PR on PRO-265; target its branch while unmerged, then `main` after rebasing                                   |
| Reverification           | When PR #551 changes or merges, or review/publication/suppression contracts change                                         |

## Outcome

An active Member presses **Approve** on a saved candidate profile. PostgreSQL
records the decision and its evidence, moves that exact candidacy from
`surfaced` to `cpl_approved`, and marks that run result `approved`. The screen
advances only after confirmed persistence. Outreach's existing protected Ready
selector then includes the candidacy.

Approval creates no campaign membership, publication batch, enrichment job,
outbox event, provider effect or send. Explicit publication remains the next
independent action. There is no new Ready table or pipeline state.

## Research and predecessor review

Read PRO-266, its linked Approval Flow plan, PRO-265, PR #551's body, changed
files and relevant diff, review/comment threads, current checks, and the code
and tests below. PRO-266 has no comments. At inspection PR #551 was open and
draft, had no reviewer submissions or inline comments, its current-head
[Database check](https://github.com/provena-eng/provena-os/actions/runs/35645099149)
passed, and its [CI check](https://github.com/provena-eng/provena-os/actions/runs/35645099265)
finished with six Settings browser failures (218 passed). The persisted sourcing
fixture now leaves a pristine global Crust connection that the Settings fixture
previously assumed was absent. This child change isolates that fixture without
deleting the run-pinned connection. These are dependency-head observations; the
child must pass its own current-head checks.

PR #551 reports earlier local foundation/browser runs blocked by an existing
Inngest process on ports 8288/8289. It also fixes a browser fixture race by
waiting for strategy approval and Run POST completion. Preserve that request
synchronization in the approval journey; do not replace it with sleeps or
assume the earlier head's results validate the latest head.

| Observed behavior                                                                                                                                                                  | Evidence                                                                                                                                                                                                                                                                          | Consequence                                                                                                         |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| PRO-265 already supplies a run-pinned route, whole-run counts, stable navigation and the exact stored profile/scoring evidence.                                                    | [Review SQL](../../supabase/migrations/20260921164625_candidate_profile_review_reads.sql), [loader](../../apps/web/src/features/roles/candidate-review-data.ts), [screen](../../apps/web/src/features/roles/components/review-screen.tsx)                                         | Extend this flow; retain its snapshot and navigation guarantees.                                                    |
| `CandidateReviewDetail` lacks candidacy ID, lock version, disposition and mutation eligibility. The screen has no decision controls.                                               | [Application types](../../packages/application/src/candidate-review.ts), [component tests](../../apps/web/src/features/roles/components/review-screen.test.tsx)                                                                                                                   | Add a validated decision context and a real Approve action. Do not infer write authority from `selectedReviewable`. |
| The queue already excludes decided, suppressed, duplicate and unlinked results. Explicit decided selections get a generic unavailable/no-pending state.                            | [Queue and detail readers](../../supabase/migrations/20260921164625_candidate_profile_review_reads.sql)                                                                                                                                                                           | Reuse queue ordering/counts; add a truthful saved-decision state for reload and conflict recovery.                  |
| `review_actions` is append-only, has a unique terminal decision per result, and has a composite result/candidacy FK. Results already carry `review_disposition` and `reviewed_at`. | [Baseline](../../supabase/migrations/20260830020852_create_v1_product_schema_baseline.sql), [restored composite associations](../../supabase/migrations/20260917042941_remove_strategy_and_sourcing_lanes.sql), [Prisma projection](../../packages/database/prisma/schema.prisma) | Activate the existing schema. No additional queue or decision ledger is expected.                                   |
| `surfaced → cpl_approved` already exists. The protected transition owns event sequencing, optimistic locking and the candidacy projection.                                         | [Domain graph](../../packages/domain/src/candidate-pipeline.ts), [transition SQL](../../supabase/migrations/20260907023923_publish_campaign_members.sql)                                                                                                                          | Call the transition inside the approval transaction; never update pipeline state directly.                          |
| Ready selects `cpl_approved` candidacies and includes current suppression evidence; the selector makes suppressed rows unselectable.                                               | [Ready SQL](../../supabase/migrations/20260907023923_publish_campaign_members.sql), [selection action](../../apps/web/src/features/outreach/publish-selection-actions.ts), [selection state](../../apps/web/src/features/outreach/publish-selection-state.ts)                     | The state transition feeds Ready immediately. Historical approved counts are not an unsuppressed Ready count.       |
| Publish locks Company/Role/Brain before Person, safety subjects and candidacy; suppression holds the Company root before its descendants.                                          | [Publish SQL](../../supabase/migrations/20260907023923_publish_campaign_members.sql), [current suppression wrapper](../../supabase/migrations/20260908072000_sending_provider_state_recovery.sql)                                                                                 | Approval must use the same ordering and recheck suppression after waits.                                            |

The current checkout already contains the dependency; it does not need to be
reimplemented. The older parent plan's fixture-screen observations are
historical. Existing untracked `.codex/` and `docs/plans/candidate-review.md`
were present before this task and are preserved.

## Scope and decisions

- Implement single-candidate Approve end to end. PRO-267 owns Reject, PRO-268
  owns Skip/revisit, PRO-269 owns richer profiles, PRO-270 owns the completion
  handoff to Publish, and PRO-271 owns broader integrated acceptance.
- Keep Reject, Skip, bulk actions and Undo absent until their real commands
  exist. Previous/Next remain browsing actions and do not write decisions.
- New approval requires an active Member, active Company and active Role,
  current approved Role Brain, completed `crust_search` run, eligible linked
  result, `pending` disposition, `surfaced` candidacy and no current suppression.
  Treat active Role as `status = 'active'` for this ticket; draft, paused and
  archived Roles remain readable where existing authorization permits, but
  cannot receive new approvals. This is the plan's interpretation of the
  ticket's active-Role requirement.
- Keep the completed run's historical strategy and profile. A newer strategy
  or run does not invalidate them. The _current Role Brain_ must nevertheless
  be approved; no campaign-copy/client-review gate is added to Approve.
- Missing optional profile fields or AI scoring do not prevent approval of a
  successfully loaded profile. Unavailable, inconsistent or unsupported detail
  does not expose Approve.
- Use existing active-Member workspace scope. Do not invent owner-only access
  or a new authorization scheme.

## Implementation order

These steps belong in one coherent change with their tests, rather than
separate schema-only, service-only and UI-only PRs.

### 1. Extend the review read with decision context

Extend `private.load_candidate_review_detail` and the corresponding application
types/adapter to return the selected result's candidacy ID, current pipeline
state, candidacy lock version, review disposition, and a typed approval
availability/reason. Bind these to the same result, run, strategy and profile
already returned by the detail read. Keep bigint versions lossless across the
SQL/TypeScript/browser boundary, using a validated decimal string for transport.

The read should also expose the existing terminal decision's ID, actor and time
for an explicitly selected decided result. Adjust `candidate-review-data.ts`
to load that selection even when the queue has no pending candidates. Keep
counts/navigation independent of detail failure. If decision metadata needs to
survive an unavailable profile, return its small receipt in the queue projection
without requiring profile decoding.

Do not turn archived-Role history into a write surface. Queue membership alone
does not include the new lifecycle/Brain gate, so the UI must use the explicit
decision context. A command always repeats these checks under locks.

### 2. Add one atomic protected approval command

Create an additive migration with
`pnpm db:migration:new -- approve_reviewed_candidate`. Proposed entry point:
`private.approve_reviewed_candidate`. It accepts approval only; it is not a
generic pipeline mutation endpoint.

The request includes Role, run, result, candidacy, expected profile snapshot,
expected strategy version, expected candidacy lock version, expected review
disposition and a UUID idempotency key. Actor Member/auth-user IDs and a
correlation ID come from the server. Profiles, names, scores, timestamps and a
caller-selected target pipeline state are not trusted inputs.

Within one transaction:

1. Validate the request; authenticate the active Member/auth-user pair under
   lock and establish current read authorization plus exact Role/run/result
   ownership. Lock Company and Role roots in the existing order. Read access
   is the condition for recovering a receipt; active lifecycle conditions are
   additional conditions for a new write.
2. Resolve the idempotency record using a command-and-Member scope and the
   submitted key. Canonically hash the decision and all target/evidence/expected
   state fields, including Role ID; exclude correlation ID so a new transport
   attempt can replay. Lock/claim via the existing unique `(scope, key)` pattern.
   An exact completed request returns its saved receipt before checking mutable
   new-write gates. Changed payload under that key returns a conflict.
3. For new work, lock current Role Brain, the exact run, Person, sorted contact
   safety subjects, candidacy and result. Preserve the common ordering
   `Company → Role → Brain → Person → safety subjects → candidacy`; run/result
   locks must not introduce an inversion with sourcing. Do not acquire an
   unrelated campaign/provider lock. Re-read identity, lifecycle, completed
   status, current Brain approval, eligibility, disposition, state/version and
   suppression after the locks are held. Assert result/run strategy and
   result/person/snapshot associations as well as posted evidence equality.
4. Append one `app.review_actions` row with `action = 'approve'`, exact result
   and candidacy, actor and database time. Leave feedback/bulk references null.
5. Call `private.transition_candidate` with the supplied expected lock version,
   member actor, target `cpl_approved`, `source_type = 'review_action'` and the
   new review-action ID. Require `transitioned`. An unexpected refusal aborts
   all writes; do not catch it and leave an orphan review action.
6. Set only that result's disposition to `approved` and `reviewed_at` to the
   decision time. Preserve ranking, eligibility, snapshot, strategy and other
   historical run evidence.
7. Append an audit event and complete the idempotency receipt. Freeze the
   Role/run/result/candidacy/profile/strategy IDs, review-action/event IDs,
   original actor/time and resulting lock version in IDs-only evidence. The
   state event's metadata/audit evidence can hold these pointers without
   duplicating a profile or introducing another ledger.

Return `approved` or `replayed` with the same durable decision receipt, and
explicit refusals for authorization/scope, invalid input, inactive lifecycle,
unapproved Brain, unfinished run, unavailable/ineligible target, suppression,
stale state/disposition/evidence and idempotency conflict. Never report a
different reviewer's action as this request's success.

Business refusals leave no decision/event/projection or completed receipt.
Clean up a newly claimed idempotency row on a controlled refusal; required-write
failures roll the whole statement back. Contact-safety subject maintenance
must not become a partial success path. Do not expire a completed approval
receipt into permission to execute again; document retention consistently with
the existing ledger and retain immutable audit evidence.

Exact replay after approval, subsequent publication, Role archival, Brain edit
or new suppression returns the original receipt when current read access still
allows it. It does not assert the candidacy is _currently_ Ready. An inactive
Member or otherwise lost read authorization still gets no result.

Use the established private security-definer architecture, empty `search_path`,
qualified SQL and explicit EXECUTE access only for `provena_web`. Preserve
default-deny tables and the absence of a public generic transition door. These
controls follow the repository's [accepted migration ADR](../adr/0001-supabase-sql-migrations.md)
and [Supabase function-security guidance](https://supabase.com/docs/guides/database/functions).

### 3. Add the application port, adapter and authenticated Server Action

Add an approval-specific use case/port and result types beside
`packages/application/src/candidate-review.ts`, with its database adapter beside
`packages/database/src/candidate-review-repository.ts`. Compose the command into
`Database` as web-only and export through package entry points. Validate inputs
and every returned outcome/receipt at runtime, including receipt-target
consistency. The adapter performs one protected function call; it must not split
review insertion, transition and projection updates across application queries.

Add `candidate-review-actions.ts` and its action-state contract under the Role
feature. Use `requireActiveMember`, a strict schema, server-generated correlation
ID, sanitized failure reporting and reliable database closure. Reject posted
actor fields and malformed/duplicate form values. Direct POST receives all the
same protected checks as the UI.

After confirmed success/replay, revalidate the review, Sourcing, Role overview
and Outreach surfaces that display affected state. Refresh counts from protected
reads. Re-read the pinned run's queue anchored at the decided result to choose
the next _currently_ reviewable candidate; do not trust a pre-save next ID.
If the fresh read fails after a successful save, preserve the saved receipt and
show a reload/retry-navigation state, not “approval failed.”

### 4. Enable Approve and reliable post-save navigation

Add the action group beneath the existing profile using its Button/Alert
primitives and localized `apps/web/messages/en.json` copy. Show **Approve** only
with loaded profile and valid decision context; explain a known disabled reason.
Keep all existing profile provenance and partial-data behavior.

Capture one immutable request and idempotency key per attempted decision. During
the save, disable the action group and in-screen navigation that would replace
the selected card. Guard against double clicks. A lost response retries the
same key and original evidence/version; do not create a new request or silently
refresh its expected version.

On a refusal, retain the card and an accessible inline error. A conflict says
the candidate changed or another reviewer decided it and offers an explicit
refresh/continue path. It must not auto-approve the replacement card. On success,
announce the recorded approval and advance only after the committed receipt is
known. Preserve the run in the URL and focus the next candidate heading.

Use the current queue's `(match_rank, result_id)` ordering. After the last
candidate, show saved counts and the existing no-pending state. If earlier rows
remain because the Member browsed ahead, use the post-decision queue's existing
fallback to the first pending row. Zero pending is not “all approved,” and
historical approved counts are not a live Ready total.

On reload/Back to the approved result, show its persisted decision with Approve
absent and a way to continue the run. The URL pins selection; PostgreSQL owns
progress. No browser storage, background polling or durable cursor is required.

### 5. Prove approval feeds the real Ready read

Extend the provider-free persisted browser fixture from PR #551. Drive real
Approve through its Server Action, confirm the next card and changed run
counts, reload, then open Outreach's existing Publish selector and verify the
same candidacy is present. Set up ordinary publication prerequisites in the
synthetic fixture if needed to open the dialog; do not weaken its gates.

Assert database evidence: exactly one review action, one new
`surfaced → cpl_approved` event, approved disposition/time, one completed replay
receipt and audit evidence. Compare against pre-approval counts and assert no
new membership, publication batch, enrichment job/outbox or provider effect.
Keep the run's existing sourcing jobs/outbox separate from those deltas.

## Validation matrix

| Layer               | Required evidence                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| pgTAP               | Success through `provena_web`; complete IDs/actor/time/evidence chain; actual `private.load_ready_pool` result; dispositions/counts agree; public/browser/worker roles cannot invoke approval or write tables.                                                                                                                                                                                   |
| pgTAP refusals      | Foreign Role/run/result/candidacy/profile/strategy, inactive actor/Company/Role, stale lock or disposition, unapproved current Brain, unfinished run, duplicate/unlinked/ineligible result and fresh suppression all refuse without partial records. A completed run lacking AI scoring and a historical run with a newer strategy still work.                                                   |
| Replay and rollback | Exact retry and same-key changed payload; changed key cannot reapprove; replay after publication/archival/Brain change/suppression; replay with lost read access refused. Inject failures after review insertion/transition to prove every required write rolls back.                                                                                                                            |
| Real concurrency    | Two database sessions approving with the same and different keys, and approval versus suppression, Publish, Role archive, Member deactivation and Brain change. Exercise both lock-winning orders; assert truthful winner/refusal, no duplicates and no deadlock. Follow existing disposable-local concurrency scripts and integrate the added verifier into matching Database/foundation lanes. |
| Application/adapter | Request validation, typed outcome mapping, strict SQL result decoding, lossless versions, receipt association, sanitized unavailable errors and one atomic protected call.                                                                                                                                                                                                                       |
| Server Action       | Server-derived actor; malicious direct POST; exact key/evidence preservation; runtime refusal mapping; revalidation only after confirmed persistence; successful save with failed next-read remains success.                                                                                                                                                                                     |
| Component           | Pending action/navigation controls, no optimistic advance, failure on same card, conflict, exact retry, saved-decision reload, no action on missing detail, final/earlier-pending navigation, count refresh and accessible announcements/focus.                                                                                                                                                  |
| Browser             | Real approval → persisted Ready selector; reload and historical run pinning; lost-response retry; direct-POST refusals; narrow 320px layout and accessibility. Preserve PRO-265's beyond-50-results regression.                                                                                                                                                                                  |

Run focused Vitest suites in `@provena/application`, `@provena/database` and
`@provena/web`, the new pgTAP/concurrency cases, then the repository gates:

1. `pnpm check:foundation` — includes `pnpm check`, database checks, recovery and
   integration in the required order. Add any new concurrency lane in both the
   workflow and its parity contract.
2. `pnpm local:setup` after foundation/recovery, then `pnpm test:e2e`.
3. Prettier on touched docs, `git diff --check`, and the final PR's current-head
   `CI` and `Database` checks when a PR is authorized.

Use Node `24.19.0` and pnpm `11.24.0`. Both are installed, but this shell defaults
to Node `20.20.1`; select the installed Node 24 binary before running pnpm.
Serialize destructive local setup/database/browser lanes and preserve other
process owners. No hosted mutation or provider execution is needed.

## Compatibility, documentation and recovery

- Keep the migration additive and retain the old protected read signatures.
  Additional JSON fields must remain acceptable to the prior read-only adapter.
  Advance the checked schema head and web minimum to the new migration;
  preserve the worker/database compatibility floor unless a real incompatible
  contract change requires otherwise. Re-derive revision metadata after rebase.
- Update schema/privilege/readiness tests and schema-bound fixtures. Verify
  Prisma projection/generation; a functions-only change should not require
  speculative table fields. The reused ledgers are already classified for
  backup; verify coverage rather than add a new payload class.
- Update `AGENTS.md`, `README.md`, PRD V1-SCR-7/8, and the database implementation
  contract to say Approve is live while Reject/Skip and the Candidates tab remain
  deferred/fixture-backed. Preserve the separation of approval, publication and
  sending. Record the command's audit action and typed refusal outcomes without
  profile bodies or personal data in operational logs.
- Apply the migration before the new web build during an independently
  authorized release. A read-only web rollback can retain the additive migration
  and already-recorded decisions. Withdraw the Approve control or fix forward;
  never delete review events, rewind candidacies or restore fixture mutations.

## Completion criteria and handoff

- [x] One approval records the exact viewed evidence and becomes visible through
      the real protected Ready reader, with no outreach/enrichment side effects.
- [x] Retry, conflict, authorization, suppression and rollback behavior is proved
      at the database, Server Action and UI boundaries.
- [x] The browser advances only on confirmed persistence and reload explains an
      existing decision without offering it again.
- [ ] Required local gates and current-head CI pass, with any external blockers
      reported explicitly rather than credited as passing evidence.
- [x] Current-boundary docs describe Approve only; PRO-267/268 receive the reusable
      decision identity, lock/replay conventions, receipt shape and test fixtures.

Implementation covers the protected SQL command, application and database
ports, Server Action, review screen, and persisted Ready projection.

## Delivery evidence

The implementation and final diff were reviewed against PR #551's exact head,
`e6d182eac2f8e17905bd544a75ac6f5ac72f24c4`. At the publication checkpoint on
September 21, 2026:

- `pnpm check` passed, including formatting, architecture/environment checks,
  types, all package tests and both production builds.
- Clean `pnpm db:test` passed: 111 files, 5,504 assertions. Candidate Review's
  62 assertions include exact evidence/actor/time linkage, current authorization,
  scope and lifecycle refusals, replay after changed gates, no partial refusal
  records and an injected late audit failure that rolls the whole approval back.
- The disposable Candidate Review concurrency verifier passed with observed
  database blocking for same-key replay, competing reviewers, Role archival
  and a suppression committed while approval waits. The matching workflow and
  foundation ordering contract passed all 37 tests. The broader cross-workflow
  concurrency matrix above remains an acceptance checklist, not a claim that
  every permutation was executed in this ticket.
- Focused adapter tests passed 126 cases; action, loader and component tests
  passed 53 cases, including uncertain-response retry, failure after a confirmed
  save and the final candidate's saved profile.
- The production Sourcing/Settings browser selection passed 15 tests. It
  reaches the real Publish Ready selector, verifies no approval-created
  membership or enrichment outbox event, advances only after persistence, reloads
  the final saved decision and passes the 320px accessibility check.
- [Inspected visual evidence](pro-266-visuals/README.md) records the exact
  synthetic browser states.

The full `pnpm check:foundation` run was continuing after its successful initial
`pnpm check` at this checkpoint. The full browser suite and current-head GitHub
`CI` and `Database` conclusions are maintained in the delivery PR; this document
records the evidence available when the implementation was submitted, and does
not credit pending runs as passed.
