# PRO-271: Verify the Approval Flow journey

| Field                    | Value                                                                                                                                                                                                                        |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Status                   | `Superseded` by [Candidate review revamp](candidate-review-revamp.md) (PRO-332, 2026-10-08): the review screen, Skip and the review passes were removed; Approve and Reject live on the Sourcing results table and card view |
| Owner                    | Shivam Suri                                                                                                                                                                                                                  |
| Tracking                 | [PRO-271 / AF-07](https://linear.app/provena-os/issue/PRO-271/verify-the-approval-flow-journey-and-update-product-contracts)                                                                                                 |
| Parent                   | [Approval Flow implementation plan](https://linear.app/provena-os/document/approval-flow-implementation-plan-fe9ef1c1b4e9)                                                                                                   |
| Outcome                  | Completed sourcing run → saved-profile review → Ready → explicit subset publication, with traceable evidence                                                                                                                 |
| Working branch           | `codex/pro-271-verify-the-approval-flow-journey-and-update-product-contracts`                                                                                                                                                |
| Integration base         | [PR #561 / PRO-270](https://github.com/provena-eng/provena-os/pull/561), `codex/pro-270-connect-completed-reviews-to-explicit-publish-to-outreach`                                                                           |
| Verified repository base | `8d087cac1410f113cd8a8679bd51c2cdcc53d069`                                                                                                                                                                                   |
| Last verified            | `2026-09-22`                                                                                                                                                                                                                 |
| Review cadence           | Recheck after any predecessor update and before recording final acceptance                                                                                                                                                   |

## Outcome and delivery boundary

Deliver one acceptance-and-contracts PR above the existing feature stack. The
six preceding slices are present in this checkout; this task adds integrated
proof, fixes defects that proof exposes, and reconciles product/status docs.
It does not rebuild the review or publication commands.

Linear currently lists PRO-265 through PRO-270 as In Progress. Their linked
PRs are #551, #552, #554, #555, #556 and #561. Linear's PR metadata reports
#561 open, with its head equal to the verified SHA above. These findings prove
local implementation availability, not merge, deployment or passing current CI.
Use #561 as the stack base while it remains open; recheck the actual integration
base if predecessors merge or change.

The protected flow already has the intended separation:

```text
Run request → sourcing worker + saved snapshots → completed run
                                                ↓
                                     protected profile review
                                      /         |          \
                                  Approve     Reject       Skip
                                     ↓          ↓           ↓
                                   Ready    reason +     surfaced,
                                     ↓      rejection    deferred pass
                             explicit selection
                                     ↓
                         Publish + enrichment intent
```

Approval must create no publication or enrichment intent. Rejection is
Role-specific and stores feedback without creating suppression. Skip writes an
attributed action without a pipeline transition. Only Publish creates the
canonical batch, memberships, membership-sourced transitions and IDs-only
enrichment event. Actual enrichment execution and sending are beyond this
acceptance journey.

## What the research established

These are source-inspection findings unless explicitly marked as executed.

| Existing evidence                                                                                                                                                                                                                                                                                             | Remaining AF-07 work                                                                                                                                          |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Sourcing worker integration](../../apps/workflows/testkit/verify-sourcing-run-integration.ts) runs the real dispatcher and sourcing/evaluation workers with injected fakes and PostgreSQL.                                                                                                                   | Carry those worker-produced identities into real browser reads and actions. Current worker acceptance stops before candidate review.                          |
| [Review browser coverage](../../apps/web/e2e/candidate-review.spec.ts) exercises 55 profiles, v1/v2/v3 display, image fallback, focused navigation, 320 px reflow, skipped passes and older-run resume.                                                                                                       | Reuse this coverage and fill the state/visual gaps; do not duplicate the whole suite.                                                                         |
| [Sourcing browser coverage](../../apps/web/e2e/sourcing-run.spec.ts) already approves, rejects, skips, cancels publication, publishes one of two approvals and replays a lost Publish response. It checks batch, membership, event lineage and unchanged sending evidence.                                    | Strengthen the same journey's upstream provenance and add browser-level decision replay/authorization cases.                                                  |
| [Browser sourcing fixture](../../apps/web/e2e/sourcing-fixture.ts) uses protected worker SQL and the real scorer, but builds normalized profiles itself instead of executing `runSourcingRun`.                                                                                                                | Add a bounded worker fixture that runs production normalization and orchestration over synthetic provider-shaped rows. Keep existing focused fixtures useful. |
| [Concurrency verifier](../../scripts/local/verify-candidate-review-concurrency.ts) already observes lock waits for replay, Approve/Reject/Skip races, archival and suppression; pgTAP suites 156–158 check protected commands and atomicity.                                                                  | Complete the matrix with distinct actors where required and assert each winning receipt's full lineage, not only aggregate counts.                            |
| [Profile normalizer](../../packages/application/src/sourcing-run-normalizer.ts) stores v3 education degree, description and location, bounded history and truncation evidence. The [model projection](../../packages/application/src/sourcing-profile-projection.ts) reconstructs nested allow-listed fields. | Prove production ingestion reaches the card without changing model input. Employment descriptions and field of study remain unverified and excluded.          |
| [PRD V1-SCR-7/8](../PRD.md) already describes live review and separate publication.                                                                                                                                                                                                                           | Preserve that amendment and clarify remaining target-only review capabilities and feedback-learning language.                                                 |
| [AGENTS](../../AGENTS.md) still says no production candidate creation command is wired; the [design handoff](../design_handoff_provena_os/README.md) still describes sourcing/review as a disabled preview. The parent Linear plan says implementation has not started.                                       | Reconcile the stale claims against the delivered slices and their actual validation status.                                                                   |
| [Schema constants](../../packages/database/src/schema-compatibility.ts) require web revision `20260922004517`, with worker/database runtime floor `20260920150000`. [Persistence documentation](../SUPABASE_IMPLEMENTATION.md) still describes all current bounds as `20260920150000`.                        | Correct the compatibility description and document migration-before-web rollout and history-preserving rollback.                                              |

## Implementation sequence

### 1. Establish a reproducible acceptance baseline

Inventory the issue's criteria against named tests and evidence files before
adding tests. Mark each as covered, needs integrated coverage, needs visual
inspection, or blocked; every acceptance criterion must end with a concrete
test or checked artifact.

Use Node `24.19.0` and pnpm `11.24.0`. This session's default shell selected
Node `20.20.1`, which cannot start the pinned pnpm; the required Node is already
installed under `/Users/shivamsuri/.nvm/versions/node/v24.19.0/bin`.

The isolated command below was executed during research and failed because
`supabase/config.toml` contains `auth.external.google` while the exact section
list in `scripts/database/auth-config-contract.test.ts` omits it:

```sh
/Users/shivamsuri/.nvm/versions/node/v24.19.0/bin/node --import tsx --test scripts/database/auth-config-contract.test.ts
```

Reconcile that test with the intended checked Google configuration before the
full gate. Preserve exact assertions about allowed sections/settings; do not
ignore unexpected sections or weaken the Auth guard to obtain a pass. Keep
this prerequisite repair isolated and clearly attributed.

PR #561 also reports a blocked browser preflight caused by an existing Inngest
listener at port 8288. Recheck current ownership before acceptance. Serialize
Supabase resets and server-backed suites; stop only processes started by this
task. A prior focused run that bypassed preflight is diagnostic evidence, not
the required full-suite result.

### 2. Connect worker-produced runs to the browser journey

Add a test-only sourcing worker bridge using the existing pattern in
[the enrichment fixture](../../apps/web/e2e/outreach-members-fixture.ts) and
[its child entry point](../../apps/web/e2e/outreach-enrichment-worker-fixture.ts).
Keep worker-only imports inside the workflow/testkit child composition; expose
only validated scenario inputs and sanitized identifiers/counts to Playwright.
Do not add a product route, environment flag or table-write bypass.

The bridge should consume the exact run queued by the real Sourcing action,
exercise `createOutboxDispatcher` and `createExecuteSourcingRun`, and inject a
recording `SourcingRunSearchPort` over synthetic provider-shaped rows. Let
`runSourcingRun` normalize, score and persist them through the production
database adapter. For judgement scenarios use `createEvaluateSourcingRun` with
a fake judge, including one permanently unscored batch that still finalizes
the run. Reuse or minimally extend `packages/testkit/src/sourcing-run-fakes.ts`.

Guard the child with the existing disposable-local topology and provider-free
environment conventions. Unexpected provider network requests must fail the
test. Preserve production event schemas and database-role grants. Return the
exact run/result/profile/strategy/candidacy identifiers, worker identities,
fake call counts and safe outcomes; no raw profiles, tokens or credentials.

Add a dedicated `apps/web/e2e/approval-flow.spec.ts` or extend the existing
journey where reuse is clearer. Do not keep two identical happy-path cases.
Use one persisted run of at least 55 results to prove navigation and decisions
beyond the first 50. Finish its pending review through real actions, exercise
a finite skipped pass, then open Outreach and explicitly publish a subset of
its approved candidates. Leave at least one approval Ready, one rejection
rejected, and one deferred candidate surfaced. Resume the old run after a
newer run completes and verify the original profile and scoring references.

Keep historical v1/v2 snapshot fixtures separate from current v3 worker
output: do not make the current producer fabricate a legacy schema version.
Use bounded sibling cases for signal-only runs and incompletely judged runs.

### 3. Assert the persisted contract at every boundary

Extend the existing footprint readers with runtime-validated, IDs-only lineage
where needed. Scope assertions to this Role/run and compare before/after
footprints so unrelated synthetic rows cannot produce false failures.

| Checkpoint           | Required persisted assertions                                                                                                                                                              |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Open/navigate/reload | No decisions, feedback, enrichment work or provider effects; detail uses the result's exact snapshot and strategy, even if the Person has a newer snapshot.                                |
| Approve              | One attributed review action, one `surfaced → cpl_approved` event, matching audit/receipt/evidence, approved disposition and protected Ready visibility; zero new publication rows/outbox. |
| Reject               | Required standard, approved Brain or custom reason; exact saved source identity/text; one feedback/action/state-event chain committed together; no Ready membership or suppression.        |
| Skip/re-Skip         | One action per intentional request, no action for replay, surfaced state retained, no rejection feedback, finite cursor and truthful whole-run counts.                                     |
| Cancel Publish       | No batch, membership, publication transition or enrichment event.                                                                                                                          |
| Confirm Publish      | Only the selected eligible candidacies become members; immutable batch/version lineage and membership-sourced transitions agree; exactly one canonical IDs-only enrichment intent.         |
| Replay/refusal       | Exact replay returns the original receipt/batch. Changed payload under a reused key conflicts. No duplicate or partially committed decision/feedback/event records.                        |

Assert zero new sending controls, provider effects/campaigns, release batches,
enrollments or outbound messages. Sourcing's own expected job/outbox records
must be counted separately from publication intent. Fake search/judge calls
are test execution evidence and must never be described as paid provider proof.

### 4. Close adversarial coverage at the appropriate layer

Retain the existing pgTAP, application/adapter and concurrency tests. Add only
missing assertions or compositions; full browser coverage of every SQL refusal
would be costly and redundant.

| Scenario group          | Implementation and evidence                                                                                                                                                                                                                                   |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Decision transport      | For Approve, Reject and Skip, let the real Server Action commit, drop its response, then retry the frozen request/key. Assert one write, preserved custom reason and truthful recovery. Also exercise duplicate submission and post-commit next-read failure. |
| Two reviewers           | Use two distinct active Member/auth pairs for Approve/Reject/Skip combinations, both meaningful winner orders, and re-Skip versus terminal decisions. Use observed lock waits rather than sleeps. A losing Skip cannot restore a terminal candidate.          |
| Authorization and scope | Direct action submissions with cross-Role run/result/snapshot IDs, inactive actor, archived Role/Company and stale candidacy lock must fail closed. Validate malformed/duplicate/extra form fields at the transport boundary.                                 |
| Brain changes           | Change the approved Role Brain while a review card/reason picker is open. New decisions must recheck approval; stale Brain reason provenance cannot commit. Completed replay remains governed by current read authorization.                                  |
| Publication changes     | Save/unreview copy or change Brain approval after the Ready selector opens. Confirm must honor the current protected gate, retain Ready candidates and append no partial publication.                                                                         |
| Fresh suppression       | Apply suppression before review commit and after approval/before Publish; verify refusal/exclusion under real locks. For a mixed selection, only still-eligible rows publish. Rejection itself must never create suppression.                                 |
| Profile/read failures   | Cover missing/unsupported detail independently from available counts, sparse histories, broken photos, partial dates, current/past promotions, education truncation, signal-only and incomplete AI scoring. Never convert unknowns into failed criteria.      |

Extend `scripts/local/verify-candidate-review-concurrency.ts` and pgTAP suites
156–158 for database gaps. Use real browser actions for representative stale
forms, dropped responses, two-session conflict feedback and focus recovery.
Fix any reproduced defect in its owning application/database/action/UI layer
with a regression test. No schema migration is expected merely to add proof.

### 5. Inspect and retain accessible visual evidence

Use Playwright attachments via `testInfo.outputPath` and `testInfo.attach` so
artifacts survive CI; avoid evidence that exists only at a fixed `/tmp` path.
Inspect the resulting images, not just screenshot creation or axe results.

Check desktop, 320 px reflow and enlarged text for: rich and sparse profiles,
missing/broken photo, legacy profile, rejection picker/error, saving state,
conflict, unavailable/loading regions, pending-pass completion, skipped-pass
completion and explicit Ready selection. Check keyboard-only decision/reason
and Publish operation, dialog focus/return focus, next-profile and finish
heading focus, live counts/status announcements and pending-navigation locks.
Inspect the accessibility tree and live-region behavior; distinguish that
evidence from any actual screen-reader session.

Store a small synthetic-only evidence set and notes under
`docs/plans/pro-271-visuals/`. Record viewport, case, result and final commit.

### 6. Reconcile product contracts and release notes

- `docs/PRD.md`: retain the already-amended V1-SCR-7/8 Review hop; add a concise
  current-slice boundary near V1-REV. Preserve explicit Ready/Publish semantics
  and distinguish stored rejection feedback from automated strategy learning.
  Bulk decisions, AI highlights, logos and paid profile enrichment remain
  separate target capabilities, not delivered features or AF-07 prerequisites.
- `AGENTS.md` and `README.md`: describe the live sourcing producer, protected
  review decisions and explicit publication. Remove the stale claim that no
  production candidate producer is wired. Keep the Candidates tab's fixture
  boundary explicit; an Outreach handoff does not activate that tab.
- `docs/design_handoff_provena_os/README.md`: replace the stale sourcing/review
  preview claim with a short link to the canonical current boundary, avoiding
  an unrelated whole-document rewrite.
- `docs/SUPABASE_IMPLEMENTATION.md`: reconcile the current revision windows.
  Amend `docs/DATABASE_ARCHITECTURE.md` or integration contracts only where
  evidence shows review-related drift or a defect fix changes their contract.
- Link the six delivered PRs, AF-07 tests, sanitized evidence and relevant CI
  runs from this plan. Prepare a factual status correction for the parent
  Linear plan; do not mark it Done before all gates pass. This planning task
  makes no external edits. Preserve the pre-existing untracked
  `docs/plans/candidate-review.md` and `.codex/` work.

Document profile limits precisely: v3 adds verified education source fields,
history remains bounded, v1/v2 cannot recover discarded data, employment
descriptions and field of study remain unavailable, and opening a profile
does not buy enrichment. The existing provider-shape evidence remains in
[INTEGRATION_API_READINESS.md](../INTEGRATION_API_READINESS.md); no fresh
provider probe was required.

## Rollout, compatibility and rollback

AF-07 should add tests/docs plus only reproduced defect fixes. If no database
contract changes, create no migration and do not raise schema floors.

For an environment receiving the feature stack, apply its reviewed migrations
in order before the new web build:

1. `20260921164625` — profile review reads.
2. `20260921200113` — approval into Ready.
3. `20260921221332` — rejection with feedback.
4. `20260922004517` — Skip, finite passes and unfinished-run discovery.

At this base, web minimum and maximum revision are `20260922004517`; worker
minimum and database runtime floor are `20260920150000`. Verify actual overlap
and the preserved legacy read signatures when selecting an older rollback
build. Compatibility alone does not prove an older worker can read new v3
profiles correctly: keep a v3-capable worker or separately prove that rollback.

If acceptance exposes a SQL defect, add a forward migration through the
repository wrapper with grants, pgTAP, revision/compatibility and projection
checks. Do not edit released migrations. Reassess deployment order and backup
classification only for actual contract changes.

Rolling back the UI may temporarily hide review/resume work. Retain all
review actions, feedback, candidate state events, idempotency receipts,
snapshots, publication batches and memberships. Never reset dispositions,
reverse terminal states or delete history to roll back presentation. Hosted
rollout is documented here and is not performed as part of acceptance.

## Validation and completion evidence

Run targeted affected tests during implementation. Then, on verified disposable
local state with the correct toolchain and provider-free ports available, run:

```sh
pnpm check:foundation
pnpm local:setup
pnpm test:e2e
```

Run each command only after the preceding command succeeds. Foundation already
starts with `pnpm check` and owns the required pgTAP, concurrency, drift,
backup/recovery, reprovisioning and integration order. The second setup restores
the logins and empty synthetic state required before the browser suites. Do not
substitute `db:reset`, bypass provider-free guards or run resets concurrently.

Record exact commands, final SHA, named cases, outcomes, safe failure reasons,
screenshots/axe attachments and relevant current-head CI/Database links when
available. If a prerequisite remains blocked, report it as incomplete acceptance.

Completion requires all seven issue criteria to have evidence, all required
gates to pass, docs to match current behavior, and zero hosted mutations, paid
provider exercises or outreach activation. No product decision blocks starting.
The main delivery risks are predecessor changes, shared test resources and
defects exposed by integrated replay/authorization scenarios.

## Implemented acceptance changes

- The browser bridge in
  [sourcing-worker-bridge.ts](../../apps/web/e2e/sourcing-worker-bridge.ts)
  starts the worker-only
  [sourcing-run-browser-fixture.ts](../../apps/workflows/testkit/sourcing-run-browser-fixture.ts)
  with a strict IDs-and-counts IPC contract. The authenticated Playwright
  worker owns and proves the ready, disposable local topology for the lifetime
  of the child; the child reuses that guarded session instead of competing for
  its exclusive lifecycle lock. It consumes the exact queued run through the
  real outbox dispatcher and sourcing/evaluation workers, and injects
  namespaced synthetic search rows and a fake judge. Its asserted
  network-attempt counter must remain zero; this is a provider-free fake
  composition, not paid-provider evidence.
- The integrated case in
  [sourcing-run.spec.ts](../../apps/web/e2e/sourcing-run.spec.ts) carries 55
  worker-produced v3 profiles through real browser review. It drops exactly
  one POST response each for Approve, Reject and Skip, retries the frozen
  request, checks every deferred row, publishes one of two Ready candidates,
  and leaves the other approval, rejection and skipped rows in their expected
  states. A bounded sibling case covers a permanently failed judgement whose
  saved profile remains reviewable.
- Approval now uses the same browser-transport containment boundary as Reject
  and Skip. A rejected action promise renders stable unknown-outcome copy and
  a retry reuses the frozen request identity.
- The local concurrency verifier now races distinct Member actors for mixed
  decisions and proves the winning action/event actor plus exact role,
  candidacy, snapshot, strategy, feedback and timestamp lineage. Same-key
  replay deliberately remains the same actor.
- The Auth configuration contract now includes the exact checked Google
  section, enablement, client and callback settings instead of omitting that
  section from the closed inventory.
- Acceptance also exposed two predecessor test-contract drifts. The Sourcing
  page test now mocks the server-only unfinished-run reader and selects the
  intended first Suspense region from the page's current two-region layout;
  the catalogue no longer retains the obsolete `states.complete*` copy that
  was replaced by `finish.*` messages.
- The current product, persistence and handoff documents now distinguish the
  live sourcing/review/Ready/Publish path from fixture-backed Candidates,
  stored feedback from automated learning, and migration-compatible rollback
  from history deletion. No migration or production runtime gate changed.

## Acceptance evidence

| Evidence                                                                               | Proven by this change                                                                                                                                                                                                                                                                                                                                                                                                                                         | Execution status on 2026-09-22                                                                                                 |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Approval response-loss containment                                                     | New component regression test retries the frozen approval after a rejected action promise.                                                                                                                                                                                                                                                                                                                                                                    | Passed in the 24-test Review screen unit suite and in `pnpm check`.                                                            |
| Real worker → review → subset Publish journey                                          | New 55-row browser case, exact skipped-row set, worker/result/snapshot/candidacy identities, fake search/judge call counts, and unchanged sending footprint.                                                                                                                                                                                                                                                                                                  | Implemented, but not executed because the root provider-free port guard refused occupied port 8288.                            |
| Approve/Reject/Skip lost responses                                                     | New browser routes drop one exact POST response per action, assert one drop, unroute, and recover by same-key retry.                                                                                                                                                                                                                                                                                                                                          | Implemented, but browser execution is blocked by the same guard.                                                               |
| Incomplete judgement reviewability                                                     | New worker case permanently fails the fake judgement, completes the run, and opens the saved profiles as not fully scored.                                                                                                                                                                                                                                                                                                                                    | Implemented, but browser execution is blocked by the same guard.                                                               |
| Mixed-decision races and lineage                                                       | Changed disposable-local concurrency verifier uses two Members and checks all eight terminal action/event chains, rejection feedback and five winning skips.                                                                                                                                                                                                                                                                                                  | Passed after a fresh `pnpm local:setup`.                                                                                       |
| Authorization, scope, stale Brain/suppression and publication conflicts                | Existing pgTAP, action, adapter, focused browser and concurrency coverage from [PRs #551](https://github.com/provena-eng/provena-os/pull/551), [#552](https://github.com/provena-eng/provena-os/pull/552), [#554](https://github.com/provena-eng/provena-os/pull/554), [#555](https://github.com/provena-eng/provena-os/pull/555), [#556](https://github.com/provena-eng/provena-os/pull/556) and [#561](https://github.com/provena-eng/provena-os/pull/561). | Unit, application and database-package suites passed; pgTAP, the full foundation sequence and browser portions were not rerun. |
| Rich, sparse, legacy, broken-photo, 320 px, keyboard/focus and Ready-selection visuals | Existing focused browser specifications are reused; the integrated case adds durable desktop, 320 px and selection attachments.                                                                                                                                                                                                                                                                                                                               | No new image was produced or inspected because browser startup was blocked. No visual artifact is claimed.                     |

The existing listener was identified as `provena-inngest-dev-15049`. Its latest
registered app sync was unreachable at its worker endpoint, but the guard does
not infer safety from that state. The task did not bypass the guard, stop or
restart that process, or run the browser suite directly. This also prevented a
complete `pnpm check:foundation` and the post-foundation browser reset sequence.

## Executed validation

All commands used Node `24.19.0` and pnpm `11.24.0`.

| Command                                                                                                                                             | Result                                                                                                                                                               |
| --------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `node --import tsx --test scripts/database/auth-config-contract.test.ts`                                                                            | Passed, 1 test.                                                                                                                                                      |
| `pnpm --filter @provena/web exec vitest run src/features/roles/components/review-screen.test.tsx`                                                   | Passed, 24 tests.                                                                                                                                                    |
| `pnpm exec tsx packages/config/scripts/verify-environment-access.ts`                                                                                | Passed across 1,627 source files and 149 rule fixtures.                                                                                                              |
| `pnpm --filter @provena/web exec vitest run 'src/app/(workspace)/roles/[roleId]/(role-tabs)/sourcing/page.test.tsx' src/i18n/catalog-usage.test.ts` | Passed, 11 tests.                                                                                                                                                    |
| `pnpm check`                                                                                                                                        | Passed: formatting, lint/architecture, typechecks, 1,435 script tests, all workspace tests (including 2,673 web and 606 workflow tests), and both production builds. |
| `pnpm local:setup && pnpm test:candidate-review-concurrency --confirm-disposable-local` under `.git/provena-agent-tools/with-local-stack-lock.sh`   | Passed on a freshly reset database through migration `20260922004517`.                                                                                               |
| `pnpm test:e2e` under the same shared-stack lock                                                                                                    | Blocked before Member or browser work: `Provider-free test ports are already in use.`                                                                                |

No hosted mutation, provider credential, paid request, outreach release or
current-head CI query was performed. Remaining acceptance gaps are the full
foundation/integration sequence, the guarded browser run and inspection of its
synthetic screenshots after port 8288 is available without taking over another
task's process.
