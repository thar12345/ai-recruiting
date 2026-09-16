# Sending deep QA and remediation

| Field                    | Value                                                     |
| ------------------------ | --------------------------------------------------------- |
| Status                   | Active                                                    |
| Owner                    | Codex, with provider, database/state, and UI audit agents |
| Tracking                 | User-requested sending QA, 2026-09-14                     |
| Target branch            | `main`                                                    |
| Verified repository base | `e37f3063bfc295424b0064fb9940854758ac416e`                |
| Last verified            | 2026-09-15                                                |

## Outcome

For the current restart checkpoint, safe environments, approvals and unfinished
work, read [the concise QA handoff](sending-qa-handoff.md). The dated evidence
below is cumulative history, not a claim that every later revision passed it.

Historical CI checkpoint: pushed `8c14dda6` failed both Application run
`34940228919` and Database run `34940228954` during local infrastructure setup,
after successful migration/seed replay through80000. Browser tests did not run.
The new sequence-plan tables were missing from the exhaustive backup manifest;
the health check correctly refuses unclassified tables. The corrected manifest
passes the actual owned-database health gate and46 backup-tool unit tests.
Independent review also found that historical plans could not be restored.
Forward90000 fixes that distinction without disabling triggers or weakening
current command eligibility. An actual identical archive fails before and
restores after the fix; all176 exported tables match by row count and complete
content digest. Superseded plans, completed enrollments, edited versions and
ambiguous sends survive. Checked SQL115 adds15 recurring assertions; the nonempty
archive run is manual evidence, not a new CI backup fixture. Final full SQL
passes145 suites/5962 assertions, and `pnpm check` passes11,216 script/package
tests, lint/types and both provider-free builds. No merge or operator upgrade has occurred. See
the restart guide for exact artifacts and the latest disposition.

Historical7a8c6791 Database CI passed setup, SQL and preceding concurrency
checks, then caught Prisma field-order drift. A fresh template0 replay of all183
committed migrations reproduced it: `anchor_policy_day` precedes the plan's
timestamps, but the checked projection placed it last. Earlier introspection
used an incremental QA database where that column had been appended, masking
the mismatch. The correction moves one Prisma field to match clean migration
history; no migration, validator or runtime behavior changes. Exact fresh
two-seed introspection, pinned validate/format and38 focused checks pass.
The new full repository check also passes11,216 script/package tests, lint/types
and both builds. These are the relevant validation, not the earlier
incremental-schema comparisons. The correction was pushed as e2ac5fc3, whose
Database34943997033 passed completely, including backup and workflow acceptance.
Application34943997027 passed repository checks but production browser tests
finished199 passed/1 failed: the Members first-send assertion expected the next
unsent position rather than70000's last proven position. The SS31 design example
pairs “step2 of3” with “next: step3”, confirming the projection's interpretation.
Later browser lanes were not reached. The UI follow-up corrects that oracle and
checks progress after reload without weakening completion/reply assertions.
It also fixes the reachable unavailable Reassign dialog's stale position-minus-one
“received” claim, using only known sender/mailbox facts when a true count is not
available. See the restart guide for verification and the next pushed checkpoint.

The be9399fd checkpoint passed Database34949428632 completely. Its Application
run34949428644 passed repository checks and production200/dev1/Publish12 browser
tests, including the repaired Members/Reassign cases, but Sending finished6
passed/5 failed at the shared whole-response-stream synchronizer. All15 attempts
received two HTTP200 action responses before a stream failed. A pinned Next
production diagnostic with the actual editor/dialog reproduced native Chromium
`net::ERR_ABORTED` after a successful action result, while the second action and
saved/resumed UI still converged; a delayed page render reproduced cancellation
of both successful streams. The correction waits for both response headers,
still requires exactly two200 responses and rejects pre-header failures. Every
existing UI, protected database and production-worker assertion remains intact;
HTTP success alone is not a business outcome. No product component or runtime
guard changes. The restart guide records corrected-helper positive/negative
verification and the next exact-head CI; this does not certify the failed run.

Verify campaign creation and confirmation, exact sequence transfer, sending
admission and execution, reply-driven stops, completion, independent holds,
recovery, and truthful UI state. Fix reproducible defects and record separately
what deterministic tests and actual provider observations establish.

The user authorizes GitHub commits, pushes and PRs, enabling relevant
gates, Instantly testing, and necessary spend with a heads-up. Live recipients
must be operator-controlled. No production candidate is an implicit fixture.
The user's latest 2026-09-15 instruction permits merging after verification.
This supersedes the earlier temporary no-merge instruction; it does not enable
provider release or establish capability evidence.

## Current evidence and constraints

- The original checkout is an older planning branch with pre-existing changes;
  remediation uses an isolated worktree and `fix/sending-deep-qa`.
- The operator explicitly approved replacing the two local app servers. They
  now run from this QA worktree against the preserved local database, upgraded
  atomically through `20260914060000` without a reset. Existing app configuration
  was validated and forwarded privately; no credential values were logged or
  persisted by the handoff. Fixed-port destructive tests still cannot use this
  database because it contains active Members and operator data.
- PR [472](https://github.com/provena-eng/provena-os/pull/472) owns the known
  ambiguous-launch recovery after warm-up drift. It merged during this audit;
  the QA branch fast-forwarded to that reviewed main revision.
- Provider capability evidence and release authority are separate from runtime
  configuration. Enabling a flag does not establish an unobserved capability.
- The separate Triage product remains unavailable; reply capture and stopping
  are in scope, fabricated classification is not.

## Sources and decisions

The sending requirements, architecture, screens, PRD, accepted ADRs, and
Outreach QA runbook define acceptance. Checked code, tests, migrations and dated
provider observations establish current behavior. Historical plans do not prove
current activation. The audit covers adjacent Publish, Contact Enrichment,
auth, suppression and workflow seams where sending depends on them.

## Delivery and resource ownership

| Slice                   | Owner          | Scope                                                                        | Status |
| ----------------------- | -------------- | ---------------------------------------------------------------------------- | ------ |
| Provider contracts      | Provider agent | Instantly adapters, provider state recovery and regressions                  | Active |
| Lifecycle safety        | State agent    | Reply/resume race, SQL migration, pgTAP and compatibility                    | Active |
| UI truth                | UI agent       | Refresh, unmatched reply visibility, components and browser regressions      | Active |
| Integration and live QA | Root           | Test environment, completion audit, provider observations, review and GitHub | Active |

Root serializes all database, provider, gate and browser operations. Agents do
not reset local state, start shared servers, or perform provider effects.

## Acceptance criteria

- [ ] Campaign create uncertainty reconciles without duplicate creation.
- [x] Provider sequence and sender closing match reviewed immutable copy.
- [ ] Release, allowance, schedule and pause/resume enforce current authority.
- [ ] Confirmed sends update the exact enrollment and ledger once.
- [ ] Replies stop applicable work, including concurrent Resume and late events.
- [ ] Completion requires proven sends for the current remaining plan and no reply.
- [ ] Suppression and health holds survive retries and independent controls.
- [ ] UI state converges after background work and preserves active edits.
- [ ] Regression, repository, database and browser gates pass, with limitations
      explicitly recorded.
- [ ] Live delivery, follow-up and reply observations are recorded for an
      operator-controlled test, including cleanup and any unproved behavior.

## Validation evidence

| Scope                  | Evidence                                                                                                                                        | Result                                                                                   |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Toolchain              | Pinned Node 24.19.0 and pnpm 11.24.0; frozen install                                                                                            | Passed                                                                                   |
| Provider lead readback | Real `status_summary.lastStep.stepID = 0_0_0`                                                                                                   | Passed adapter regression and live readback                                              |
| Recovery pagination    | 200 suppressed leads with 100-item provider page maximum                                                                                        | Passed regression                                                                        |
| Repository             | `pnpm check` on Node 24.19.0                                                                                                                    | Passed; 11,128 script/package tests, lint/types and both provider-free builds            |
| Database               | Every `supabase/tests/*.test.sql` via `psql -v ON_ERROR_STOP=1` on owned clean `sending_final`                                                  | 137 suites / 5,611 assertions passed                                                     |
| Concurrency            | `pnpm exec tsx scripts/local/verify-reply-handoff-concurrency.ts --database-port=55522 --allow-alternate-local-port --confirm-disposable-local` | Passed actual two-session schedules                                                      |
| Browser/workflow CI    | Existing authenticated E2E plus dirty-editor, launched-preview and observation-driven Members screenshot attachments                            | Members transitions passed on ca13204d; full browser gate awaits Publish baseline repair |

### Reproduced defects and remediation

- Valid Instantly `0_0_0` step coordinates were rejected as non-UUIDs.
- Suppressed-lead recovery requested 200 records against a 100-record API cap.
- Resume could mutate a replied or unsafe provider lead, or mark an expired
  preflight dispatched. Preflight and positive readback now fail closed.
- Uncertain paid-order responses were treated as definite failures. They now
  retain ambiguous intent for existing readback rather than risk duplicate orders.
- A reply could lose its provider Stop behind concurrent Resume. Migration
  `20260914030000` supersedes unsent Resume and compensates possible dispatch.
- Final-send completion depended on a separate callback. Migration
  `20260914040000` derives it from every actual step and provides bounded recovery.
  Independent review also found an enrollment/membership lock inversion; an
  actual two-session regression and canonical ancestor-order fix now pass.
- Dirty sequence collapse lost copy, background refresh interrupted editing,
  empty member pages hid unmatched replies, and local launch was labelled Live.
  Component regressions and an authenticated browser regression cover the fixes.
- Fully missed outbound webhooks were staged by history but not reduced into
  send facts. Conservative recovery in `20260914050000` preserves ambiguous
  cross-source events rather than counting them twice; temporal proximity alone
  does not certify duplicate physical mail.
- The stricter race fixture exposed an exact-step bounce-before-send null-message
  failure. `20260914045000` allocates that outbound message before delivery and
  preserves later send adoption and contact invalidation.
- Initial CI exposed a migration-session leak in `20260914050000`: the runner's
  next migration-ledger write inherited `provena_migrator` and was denied. A
  shared-connection disposable-database reproduction failed before the fix and
  passed after restoring the role and search path before commit. A regression
  checks session cleanup across all four QA migrations; separate per-file psql
  sessions had hidden this boundary in the earlier local sweep.
- Post-restart browser inspection found that launched campaigns retained only
  step/day/subject rows and hid every body and the sender preview. The read-only
  sequence now reuses the existing preview while keeping mutation controls
  disabled. Chrome verified three stored bodies and sender-dependent From and
  closing lines; 53 focused component tests passed and an authenticated
  synthetic browser regression captures this state.
- The actual local Sending cron failed with `sending_subscription_invalid_scope`:
  valid local HTTP app configuration was incorrectly selected for HTTPS-only
  webhook management. Composition now leaves only that capability unavailable;
  the actual local worker subsequently completed with 19 history pages committed.
  Thirteen new failing cases reproduced the problem before the fix, including
  the composed worker; 29 targeted tests and workflows typecheck passed afterward.
- A matched reply arriving after final-send completion or a manual stop stayed
  labelled/counting as no response/stopped. The UI projection and protected
  summary now prefer the actual matched reply while preserving historical
  execution state. Migration `20260914060000` changes only the read projection;
  the expanded completion suite failed two assertions before it and passed
  35/35 afterward, with the existing 129/129 member-facet assertions preserved.
- A new authenticated Members regression drives real protected send, attribution
  and reply reducers while the page stays open, then checks step progress,
  completion, reply counts, polling, reload and a late reply. It uses synthetic
  provider observations, not actual delivery. Browser execution is pending the
  isolated CI stack; no active operator database is reset for this test.
  Independent rollback-only execution of the three new helper bodies against
  disposable PostgreSQL passed seeding, send attribution, completion, reply,
  Stop claim/dispatch/confirmation and late-reply projection. It found a pending
  Triage copy assertion error, corrected before browser execution.
- The prior production browser run reported 199 passed, four skipped and one
  flaky dirty-editor case after two request-counter failures; the strict flaky
  gate correctly failed the run. Its screenshot retained the unsaved subject,
  focus and dirty preview. The counter treated every same-path RSC request as a
  refresh, including Next's explicitly marked production Link prefetches. The
  corrected oracle distinguishes only the pinned framework prefetch headers,
  still requires zero genuine or unrecognized refresh requests, and includes
  redacted request diagnostics on failure. Eight classifier regressions pass;
  the original request's exact cause remains unproven pending the browser rerun.
- The manual Stop/Resume browser scenario now extends beyond queued intent:
  exact worker claim, dispatch and readback confirmations must yield Stopped
  with actor/no actions, or In sequence with Stop restored, through automatic
  refresh and reload. The generalized helper's exact bodies passed independent
  rollback-only execution for manual Stop, mailbox Resume and reply Stop.
- Exact-head `eb80b45f` Database CI passed all 137 suites / 5,625 assertions,
  workflow runtime, drift/recovery and concurrency checks. Its production
  browser run passed 199 tests (including dirty-copy preservation) and skipped
  four, but the two new Members scenarios failed before their worker mutations:
  the fixture owner's `SET ROLE provena_worker` is correctly forbidden in the
  canonical CI stack. The earlier rollback-only audit did not reproduce that
  login boundary. Both helpers now commit their owner-only scope read, then use
  the existing restricted worker login for protected commands, without new
  grants or altered guards. Exact helper bodies passed manual Stop/Resume,
  first/final sends, reply Stop, late reply and facets with actual restricted
  runtime logins in a separately owned `sending_worker_fixture_qa` database;
  the old owner role switch was independently confirmed denied. Browser rerun
  remains required. Retained prior-run screenshots were visually inspected for
  desktop light/dark Members, stacked mobile rows and the launched copy preview.
  Eight unit regressions also verify actual helper connection ordering, restricted
  worker-only commands, transaction rollback and cleanup; the full `pnpm check`
  passed 11,122 tests after the connection repair.
- Revision `ca13204d` passed Database CI and all new Members browser scenarios
  without retries: worker-confirmed manual Stop/Resume, observation-driven
  step/final-send/reply transitions, late replies, automatic refresh, reload and
  dirty-copy preservation. Their retained screenshots were visually inspected.
  Production browser CI still failed two separate Publish cases: their global
  provider-effect count expected an empty database but now saw three legitimate
  synthetic effects from those preceding Members tests. The failure occurs
  before the Publish click. The correction preserves immutable test history
  and compares the global count against a pre-fixture baseline, while retaining
  exact role-scoped zero-intent and unchanged campaign assertions. Full rerun
  remains required; no workflow, permission or product behavior is changed.
  The nine fixture regressions, web types/lint and a read-only check against the
  three retained effects in owned PostgreSQL passed; the full `pnpm check`
  passed 11,123 tests and both builds after this baseline correction.
- Continued campaign-level QA found four Pause/Resume browser cases permanently
  skipped by a client fallback constant. The existing provider-free,
  release-enabled browser lane now collects all six launch/client-review/reflow
  cases; the default production lane excludes those files to avoid duplication.
  New assertions cover pending pause/resume after reload, canceled confirmation
  writing nothing, concurrent-save refusal, exact reviewed/current/launched
  version pointers, and unchanged provider observations, effects and sends.
  Actual restricted web commands and the exact read-only footprint helper passed
  against owned disposable PostgreSQL: Pause and Resume append one intent each,
  advance desired generations, and leave provider observation unchanged. This
  is stored-intent evidence, not provider-confirmed campaign execution. Browser
  execution remains pending the next isolated CI run.
- Three rendered-component assertions reproduced misleading Pause/Resume success
  messages that claimed nothing was sending or the edited version was already
  going out. Success and review-dialog copy now explicitly describe requests
  awaiting Instantly confirmation. All 65 focused component/action/browser-lane
  contract tests passed after the correction; no provider gate was enabled in
  the operator environment.
- Campaign-control worker review found an inverted database bridge: the typed
  sending-day settlement discarded verified readback by replacing it with null,
  while the generic Pause settlement omitted the required nullable argument.
  The current SQL correctly refuses confirmed configuration/activation without
  that proof, preventing authorization from advancing. The bridge now preserves
  sending-day proof and supplies explicit null only for generic controls. Three
  real-bridge/SQL-serialization regressions failed before this correction.
  All 11 repository tests, 175 application control/day tests and 32 workflow
  control tests passed afterward. SQL suite 63 now passes 54 assertions,
  including genuinely claimed configuration/activation refusing null readback
  without consuming claims, then settling the same claims with exact evidence;
  activation records Live, a done transition and one current receipt. Existing
  non-dispatch, expiry and stale-generation cases remain. The SQL suite ran
  transactionally and rolled back on owned `sending_final` at schema600.
  No capability proof is created and no provider or release gate changes.
  The full `pnpm check` passed 11,128 tests and both builds after the bridge and
  campaign-control coverage changes. Exact-head browser/Database CI is still
  required before this revision is handed off.

### Database evidence

Owned disposable PostgreSQL on loopback port 55522 preserves the operator's
existing port-54322 database. A separate clean `sending_regression` database
replays all checked migrations without product data. Sending suites 43–50,
62 (sending), 63–69, 97/98 (sending), 104 and 105 passed on that clean database,
including all 21 completion assertions. These are targeted pgTAP results, not
the full hosted/local foundation gate. Auth/storage bootstrap ownership differs
from managed Supabase and is not a proof of managed Storage behavior.

The final sweep, after matching Supabase auth/storage ownership, RLS, extension
access and migration bookkeeping, passed all 137 database suites / 5,611
assertions. Concurrency-harness role self-grants were removed before privilege
tests; no runtime privileges were widened to pass a test. The extended real
two-session harness passed reply/Resume compensation, reply-first and send-first
completion, ancestor ordering, skip-locked recovery and concurrent stable-resource
replay with exactly one observation and delivery.
After projection migration `20260914060000`, targeted suites 01, 02, 63, 65 and
105 passed all 300 assertions. Its migration bookkeeping was completed and the
test-only self-grant removed before the structure/privilege rerun; the earlier
two failures correctly exposed those disposable-environment discrepancies.

The earlier broad run reused concurrency fixtures and failed global-count
assertions. Fresh-database reruns passed those sending assertions. The standard
foundation/browser commands cannot run safely against the operator's occupied,
fixed-port stack; the isolated GitHub Database lane remains required.

### Live operator canary, September 14

One named synthetic campaign was created using the production sequence
serializer and Instantly adapter, with durable test effects in disposable QA.
This was a provider canary, not a UI-to-Provena-worker acceptance run.

- Exact sender, two-step copy, personalisation and composed closing verified.
- Daily cap one, September 14-only window, stop-on-reply enabled and all checked
  tracking/unsubscribe switches disabled; readback matched.
- Actual first send observed at 21:54:48 UTC, with provider coordinate `0_0_0`.
  Gmail received the expected content in Spam. Inbox placement is not passed.
- A routine reply from the authorized recipient was sent at 21:58 UTC.
  Instantly then reported one reply and the lead terminal after step one.
  The production inbound-history adapter also read that exact campaign reply
  with thread and text at 21:58:58 UTC.
- The canary was paused with confirmed readback after those observations. No
  domain/mailbox purchase was made, and no follow-up day was authorized.
- Gmail's authentication summary reported SPF NONE, DKIM PASS and DMARC FAIL;
  public DNS returned no SPF or DMARC TXT policy. No DNS change was made.

This does not prove next-day follow-up delivery, long-term pacing, daily reset,
expired-window enforcement, warmed-mailbox readiness, or the local product's
webhook/recovery path. Runtime gates and capability proofs remain separate.

### Accelerated follow-up canary, September 14

A second independent test campaign used only the authorized sender and recipient,
two wrapped/personalized sequence steps and a daily limit of two. This was a
provider-only timing experiment: the private harness used the production copy
serializer, then the pinned Instantly SDK's supported minute delay for the
two-step sequence. It did not change Provena's day-offset contract or release
gates. An unfiltered campaign lead inventory was exhausted before activation;
exact sender, copy, tracking-off switches and the September 14-only window were
verified. Existing campaigns and mailbox/account limits were not changed.

- First send: 23:22:45 UTC, coordinate `0_0_0`.
- Final follow-up: 23:23:46 UTC, coordinate `0_1_0`.
- The production outbound-history adapter returned both distinct message
  resources in the same thread, in sequence order.
- Gmail displayed both in one conversation labelled Inbox. That one successful
  placement does not establish generally repaired domain deliverability.
- Instantly readback reported the lead completed with zero replies after the
  final step. This is not evidence of the local Provena membership changing.
- The campaign was paused with confirmed provider readback afterward. Both QA
  campaigns are now paused; this test sent exactly two additional messages and
  placed no domain or mailbox order.

Actual next-day timing, timezone/carryover behavior and the seven ordinary
release capabilities remain unproved; accelerated minutes cannot certify them.

History recovery repairs prior staged resources when they are replayed, but does
not rewind already-advanced cursors. Historical gaps older than the overlap need
an explicit bounded backfill; the completion sweep only repairs rows whose
confirmed, attributed step evidence already exists.
Read-only local preflight found schema head `20260914020000`, zero send
observations, zero unapplied history sends and zero active enrollments. No
historical local send backfill was therefore needed by this observation.

### Local cutover

After explicit restart approval, the four forward migrations and their exact
runner-ledger statements committed atomically in the existing local database.
Both replacement servers returned authenticated HTTP 200 readiness at schema
`20260914050000`. Chrome retained the operator's sign-in and loaded persisted
Outreach identity, members, sequence metadata, health and provider progress.
The page correctly distinguished a recorded launch from provider-confirmed
sending. The first replacement command bypassed pnpm's executable shim and
failed to resolve `@swc/helpers`; restarting through that existing shim repaired
the development runtime without a dependency or product-code change.
The tested read-only late-reply projection and its exact runner ledger were
subsequently applied atomically at `20260914060000`, without rewriting any
candidate state. The previously absent local Inngest development server was
started after confirming no pending/processing outbox or job backlog. Once the
HTTP-origin composition fix loaded, its real Sending reconciliation run
completed; the callback capability remained explicitly incomplete while
history polling and database recovery continued.

Existing gates were preserved: worker provider execution, inactive-campaign
creation and contact enrichment enabled; sending release disabled on both apps.
The latter keeps Launch/Pause/Resume controls unavailable. Existing queued
members include recipients outside the authorized Gmail canary, so a global
release switch is not an isolated one-recipient test. No release capability
proof was fabricated, no live candidate state was rewritten for testing, and
no additional provider canary was activated during cutover.

The required release evidence covers all-step/carryover counting, time-zone
counter resets, same-day counter preservation, autonomous window expiry,
unfinished-position reopening, stale-control fencing and restart after seven
zero-send calendar days. The single-send/reply canary does not fully establish
any of these seven capabilities. Several require elapsed-day observations;
normal release also requires genuine warmup age/health. The local acceptance
ledger remains provider-inert (`operation_not_bound`), not a recipient-scoped
release exception. A further live UI-to-worker test therefore requires genuine
evidence and an exclusively authorized queue, or a separately reviewed bounded
local-only canary implementation. Code tracing confirmed the prior
unfinished SND-20 integration: the production day-control loader hardcoded an
empty capability snapshot and refused prior-day active reopening.
Rapid Pause/edit/Resume was also unresolved: Resume supersedes an unconfirmed
Pause generation, but the real loader selects an update directly and an active
provider observation supplies unavailable inactivity evidence. A rollback-only
synthetic same-day/prior-authorization/edited-copy fixture reproduced this SQL
path: old Pause blocked; Resume first staged its day intent and blocked; the
same Resume replay returned an update candidate with unavailable inactivity and
no unresolved control. No capability ledger or provider was touched. The checked
application refuses that inactivity evidence even if the separate empty-capability
gate were wired. Its fake-store four-control Resume test does not prove the SQL
loader can first perform a safety pause.

The 2026-09-15 follow-up implements the missing integration in additive
migrations `20260915010000`–`20260915040000`: current Resume/day-opening safety
Pause, correct authorization identity on activation replay, immutable original
control input and read-only stale-effect recovery, and scoped current authority
projection. The legacy unbound loader remains default-deny; no synthetic proof
is installed in the operator environment. Initial safety ordering regressions
failed ten of eighteen assertions before the fix; the expanded 37-assertion
rollback suite and 108 application day tests pass. The whole-Role UI/production
worker bridge, recovery/authority suites and exact new-head full CI are still
being verified. These code changes do not establish live provider capabilities,
warmup readiness or a deploy/merge. The prior baseline `d5892c95` passed all
219 browser cases, 137 database suites/5,634 assertions, and repository gates;
new changes require new-head evidence.
The local follow-up `pnpm check` passed 11,201 script/package tests, deterministic
Prisma generation, formatting, lint/boundary checks, type checks and both
production builds. The batch was committed as `85bf3d45`; merge commit
`ad887d93` includes fetched main `e37f3063` and is pushed to PR473.
Exact-head application CI remains in progress. Database CI passed its contract
suite but failed at the admission concurrency fixture's mapping-state check.
That fixture marked a campaign created before assigning its required mapping;
the uncommitted two-line correction now passes the exact concurrency harness on
a fresh, empty, loopback-only PostgreSQL17 container. Its topology guards are
unchanged. No PR merge or hosted deployment was invoked.
Migration `20260915040000` additionally discovers eligible current interactive
commands using their exact persisted envelopes and a durable fair cursor, while
preventing day renewal from skipping a pending edited Resume. Its rollback suite
passes 38 assertions, including failed/ambiguous exclusion and created Launch
handoffs. Eight pre-fix assertions reproduced first-call authorization visibility
and terminal-transition races. Locked checks now refuse terminal intent before
effects, retain late results as evidence only, and preserve unresolved descendant
day controls for recovery without treating resolved ambiguous history as pending.
The provider-free production bridge also exposed an activation-admission mismatch:
the immutable original transition step was mistaken for the current operation.
Admission now requires the exact claimed activate control, protected original
lifecycle, configured current day/copy and unchanged account-bound authority and
effect fences. It preserves immutable steps and completed Launch history;
activation-only lock ordering and a fresh post-lock window check protect issuance
and expiry races. The worker-only admission ACL remains unchanged.
The user has explicitly approved guarded automatic replay wiring. The
existing reconciliation worker now discovers at most one current command per
sweep, reloads its original envelope/kind, and uses the existing gated control
runner. Its HTTP admission estimate plans time for reply/history recovery,
including a fresh budget check after database discovery/loading. This is the
existing soft budget, not a hard deadline: slow database/settlement calls can
overrun it and defer history to a later sweep. An uncertain in-flight effect is
never abandoned to meet a timer. Discovery itself invokes no provider
and creates no release proof. Seventeen reconciliation tests pass, including
slow discovery/loading and unavailable transport. Before the final lifecycle
and first-invocation visibility regressions were added, all 141 SQL suites passed
5,751 assertions in the empty disposable database; those later changes require
a fresh run. Real two-session claim/settlement races in a separate synthetic
clone passed in both lock orderings, without deadlocks or current-state
projection from historical evidence. No operator database or provider capability
ledger was changed.
The subsequent production-worker bridge exposed another composition mismatch:
confirmed copy/day configuration reached activation, but release admission
required an immutable transition's original `step` to be `activate`. A Resume
retains `update`, and the inactive Launch/Join history is already `done`. The
follow-up therefore preserves that history, validates the exact owned Activate
control as execution-phase evidence, and rechecks current configured-day and
release authority under parent-first locks. Its expanded admission regressions
and the final same-Role worker/UI journeys are still being verified; the earlier
green SQL run is not evidence for this later delta.
The post-activation rollback sweep passed all 141 suites / 5,781 assertions,
including 24 real-day admission cases and 38 lifecycle cases. The same-role
production-worker quick journey and normal lost-Pause readback journey passed;
the latter honored the real 120-second lease. Canonical admission concurrency
fixtures were upgraded to real day prerequisites without changing topology
guards. After the mapping-order correction described above, the exact harness
passed against an independently created disposable database on port55523.

### Remaining-plan and real outbound-evidence follow-up

Rollback reproductions confirmed that body-only edits retained old copy
attribution, 2→3 edits completed too early, 3→2 edits waited for removed steps,
and changed offsets retained old estimates. Requirements V1-OUT-78/95 and
E4/E5/E6 already require these remaining steps to follow reviewed resumed copy;
the enrollment's original version is historical identity, not the mutable plan.

Checkpointed migrations50000–70000 now separate immutable release/sent history
from revisioned remaining plans and physical-slot fulfillment. Scope/FK guards
retain campaign, enrollment, provider and candidacy ownership. Completion uses
current required positions; identical copy can leave its exact version unknown
while full body/position evidence proves one physical slot. Calendar-day
projections anchor to the first proven send when known and adjust to policy
windows, including a delayed first-send refinement. Confirmed terminal Stop
releases future estimates; pending Stop retains liability, and a bounced
attempt's debit is not silently refunded.

The actual database suite112 initially passed68 assertions, including11 protected web
Member reads: added/removed totals, last proven position, duplicate evidence,
mixed-version completion and immutable historical copy. Existing Member
suite65 passed129 assertions. Two independently seeded read-only Prisma pulls
match the reviewed projection on the isolated clone; the explicit partial-index
many-side correction has29 passing parser tests. These are not substitutes for
the final full migration, browser and CI gates.

A readonly recheck of the already authorized two-email provider canary
confirmed two additional attribution defects: both outbound API records were
HTML-only, and the follow-up carried `Re: <original actual subject>`, not the
blank subject deliberately serialized to preserve threading. Returned HTML
equaled the immutable wire body for those two observations. The outbound
adapter now retains available raw HTML without conversion; inbound
normalization is unchanged. Follow-up attribution uses proven first-send
subject lineage rather than a newly edited first-step subject. The
[provider's threading documentation](https://help.instantly.ai/en/articles/7914807-keep-email-sequences-in-the-same-thread)
supports blank-input subject inheritance; the exact API shape/equality was
observed only on these bounded canaries, not asserted universally.
No new emails, orders, or paid calls were made for this readonly check.

Suite113 passed41 tests, and existing observation/history/completion suites
49/64/105/106/107 passed433 assertions. Further tests now cover first and
follow-up observations arriving on the same history page, before the first
acknowledgment exists. The same-Role UI worker fixtures use the real Instantly
adapter with synthetic HTML-only API responses. All three real-command/worker
stories passed, including2→3,3→2 and day-seven rescheduling. This establishes
the database/worker path with an injected provider, not execution of the new
browser cases or ordinary elapsed-day behavior at Instantly.

An actual two-session reply-versus-day-settlement audit reproduced a
PostgreSQL deadlock that could abort reply processing. Its forward lock-mode
repair and both-order checked canonical concurrency verification passed, while
health and desired-state writes remain fenced. The subsequent full repository
check passed11,216 script/package tests and both provider-free builds.

The full SQL sweep then caught a real physical-capacity regression in the new
planning logic: grouping by logical position erased independently reserved
retry attempts. Restoring per-execution liabilities and narrowing supersession
and fulfillment to the actual plan pointers passes suite46's199 assertions and
suite112's74 assertions. A separate review identified Member Resume eligibility
still comparing frozen enrollment copy with current launched copy after edited
Resume. Its exact-current-plan correction passed the protected request, actual
worker claim/dispatch/readback and health/stale-plan negatives; suite112 reached85.
The final full SQL sweep passed143 suites/5909 assertions, and all three fresh
worker journeys passed again. These fixes are checkpointed in `59f11211`.

Old-head Application CI34932840259 completed with production200, development1,
Publish12 and Sending6 browser tests passing, but two lost-Pause/readback Sending
cases failing. Their pending/confirmed UI assertions need artifact-driven
diagnosis; passing the command/worker path alone does not close those failures.
The Live mismatch was then reproduced through the actual protected reader:
confirmed Resume left its separate day-authorization subject pending.
Forward revision80000 completes that subject only with exact immutable intent,
configuration/activation receipts and a current matching window. Narrow repair
uses the same proof for existing eligible records; the reader's fence stays
unchanged. Independent review, actual worker/UI-reader journeys, canonical
concurrency and the final144-suite/5947-assertion SQL sweep passed.

The paused intermediate screen is reproducible with two slow, valid Server
Actions in an isolated pinned-Next app; no action-queue deadlock was established.
The worker-backed browser cases now await both full responses under a bounded
request deadline, retaining the exact UI assertions and attaching only redacted
phase/status/duration metadata. The checked synchronizer passed fast, clock,
in-flight-refresh, slow, refusal and aborted-request diagnostics;93 focused UI
tests and lint/types passed. This does not prove the original CI timing cause.
PR473 remains not merge-ready until the exact new-head browser/Database gates pass.
Existing stored copy also contains a manual
sender sign-off; the restored preview exposes its duplication with the composed
closing, but this QA did not rewrite reviewed campaign content.

## Recovery and handoff

Preserve existing operator data and unknown provider effects. Retain ambiguous
intent for readback. Test-created provider resources must end paused with their
remaining obligations accounted for. Record exact test commands, results,
remaining gaps, external effects, and reviewed PR revisions before completion.
