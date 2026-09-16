# Sending QA — restart here

Last updated: 2026-09-15. **QA is active, not signed off.** This is the concise
restart record; [the detailed audit](sending-deep-qa.md) retains earlier evidence.

## Current status and immediate next action

The September16 merge integration is now active in
[sending-merge-integration.md](sending-merge-integration.md). Its migration
identity correction applies only to the integration source. Older source/runtime
pins and migration numbers below are historical evidence, not upgrade instructions.

### Historical September15 checkpoint

The operator-upgrade blocker below was resolved during later QA. It is retained
as historical evidence; the merge integration plan above owns the current work.

**Local upgrade was blocked on an explicit data-preservation decision.** The
read-only audit checked all676 validated application FKs. Two fail for the same
five `contact_safety_checks` rows: both their people and candidacies are missing.
The other674 passed. All five are `publish` / `allowed`, share timestamp
`2026-09-14T02:33:48.568064Z` and one Role/Company/correlation, and retain one
Member publication plus five system enrichment-completion audits. Role and
Company still exist. These are **not established disposable fixtures**.

The user has been asked asynchronously whether to archive the full contents of
exactly those five rows into a verified private recovery artifact, then remove
only those orphans. **No answer or repair approval has been received.** Do not
delete, relabel, weaken constraints or fabricate missing parents. Both full
backup sets are retained. No September15 operator migration or merge occurred.

- All Sending source CI on `a5133de4` passed:224 browser cases, the full Database
  workflow,11,218 local script/package tests and both builds. Detailed run links
  and historical evidence follow below.
- Both local update attempts stopped before migration and automatically restored
  baseline apps. Latest verified listeners: web11790(parent11766),
  workflows11791(parent11767). Both database ledgers remain14060000 and live
  release remains disabled. Old updater/inspector process pins are stale.
- No updater, backup or CI watcher is currently running. All three agents are
  done. This checkpoint adds a verified disposable-test cleanup correction and
  this updated handoff; it does not change Sending runtime code. Query the actual
  Git/PR head and require its fresh CI, rather than treating a5133de4's results
  as results for a later commit.
- Await the explicit preservation decision. Then inspect exact private records,
  take verified archival evidence before any approved repair, audit all FKs
  again, prove restoration, rehearse migrations and only then retry the local
  update with freshly reviewed process/head/config pins. Never rerun an old
  helper blindly or reset the operator database.
- Final local UI/reload acceptance and the seven ordinary provider-release
  capabilities remain outstanding. Warm-up and reliable inbox placement are
  not proven. The software test pass is not a general sending-release sign-off.

The independent cleanup fix is14 lines in
`scripts/local/verify-staging-ready-pool-admission-concurrency.ts`: Role creation
commits an automatic Strategy root, so cleanup now removes that exact scoped
root before its parents and includes it in the no-debris assertion. Actual
checked harness before the fix left1 dangling Strategy; after the fix it left0
on two runs. No safety checks were created in either case. All192 app/Auth/Storage
table counts and sorted-row digests, plus the exact role-membership graph, were
unchanged after the final run. Scoped lint, formatting, script typecheck and13
related tests pass. A full repository check was not repeated for this isolated
test-script delta. Evidence: `/private/tmp/provena-ready-pool-cleanup-evidence.json`
and `/private/tmp/provena-ready-pool-cleanup-repro.mts`. Only the synthetic orphan
created by the before-fix reproduction was removed; no operator row was touched.

## Verified CI and local update attempt history

**Latest pushed checkpoint: `a5133de4b8c8daf8292018d49579653c29f6d262`.**
The production-reproduced stream-oracle fix and this handoff are committed.
Fresh [Application34957076648](https://github.com/provena-eng/provena-os/actions/runs/34957076648)
and [Database34957076913](https://github.com/provena-eng/provena-os/actions/runs/34957076913)
now both **fully passed on exact a5133de4**. Browser results: production200,
development1, Publish12, Sending-release11 passed (224 total). All five previously
failing compound-action stories passed their retained UI/worker/DB assertions.
The final Sending lane finished at11:21UTC in8.3m. Full local checks pass11,218
tests and both builds. Fresh PR status confirms both checks SUCCESS and
OPEN/MERGEABLE. No unresolved review threads were found. The reviewed executor's
CI-gated `inspect` also passed: exact original processes/configuration,
release=false and canonical old database ledger14060000. The
reviewed backup/restore/rehearsal/update workflow then ran. **First attempt session49747
finished with failure before migration.** Configuration and13 backup artifacts
were captured, but actual restore proof failed. The workflow automatically
restarted baseline apps; root verified listeners web97689/workflows97688 and both
database ledgers still14060000. The original pinned PIDs are now obsolete.
Backup directory `/private/tmp/provena-local-backup-a5133de4` exists and must be
preserved. The private restore error was diagnosed and failure-stage reporting
was corrected for the second attempt. Do not blindly re-run the old helper. No merge or
operator migration. All source CI remains green.
Actual failure: `restore_data` COPY of `app.ai_run_sources` hit its parent
`ai_runs` FK. The helper restored all schema/constraints before the data section
of a full archive, whose TOC assumes PostgreSQL's normal pre-data/data/post-data
order. This is a backup-helper ordering error, not source corruption. Root chose
normal full-archive restore ordering with original owners/ACLs, final full
fingerprints and validated constraints; no replica mode or trigger-disable.
The separate90000 triggers-enabled historical regression remains proven.
Retry preparation uses new `-retry2` fixed targets and preserves the first
archive/failed target. New verified app parents: web97675/workflows97676.
First failed target `provena-local-restore-proof-a5133de4` remains isolated with
network mode `none`; do not confuse it with a successful restored backup. No
first-attempt migration-rehearsal container was created. Existing baseline has
three NOT VALID constraints and no disabled app triggers; retry was prepared to preserve
the exact metadata and check those rows separately with rollback-only validation
in its new disposable target. The original database is not being repaired or
relabeled as validated. CI watcher49905 is complete (exit0).
**Retry2 preparation is complete and root-reviewed.** Current ignored helper
hashes supersede the first-attempt hashes later in this historical guide:
backup `9b806447e4914e308781ccda7ef027559f3ada6f115840a3384913e85f6a25df`,
executor `fd88c3dd2a90c287396c954e6e8e7cada88b3aec0d39c54eedc00dd97cf8731e`,
inspector `56937ef48737e4878759415c4332c286ce3dc2ce5813aaba172c6501be95bf9e`.
Transaction hash remains0273743f. All backup/proof/rehearsal names now end
`-retry2`; the explicit apply confirmation does too. First artifacts are retained.
Refreshed retry2 `inspect` passed. **Retry2 session31745 finished with failure at
`restore_full_archive`, committed=false, baselineRecovery=ready.** Its13 backup
artifacts and second isolated failed target are retained. No operator migration
ran. Provider agent diagnosed this actual new failure; no further attempt is
authorized by a stale proof. Baseline app PIDs changed again. Investigate
and verify archive restoration in disposable targets before another app cutover.
**Actual retry2 blocker: pre-existing operator referential-integrity failure.**
`contact_safety_checks_candidacy_id_fkey` is marked VALID, but5 of11 safety checks
reference candidacies absent from the6 existing candidacies. The full restore
contains exactly the same11/6/5 counts and correctly refuses to recreate that FK.
No migration ran; root independently verified both ledgers14060000 and baseline
listeners web11790(parent11766)/workflows11791(parent11767). Do not drop/weaken
constraints, delete these rows, or invent missing candidacies to obtain a pass.
The complete bounded read-only FK/origin audit is summarized at the top. The
two suspected cleanup harnesses do not create safety-check rows in their actual
supported flows, and their fixture Role/Company deletion does not match this
surviving Role/Company. Their omissions do not explain these orphan records.
Both backup sets and failed targets are retained; no third attempt is prepared.
Latest fetch shows no missing main commits; PR remains OPEN/MERGEABLE.

## Earlier source checkpoints (historical, superseded)

Previous checkpoint: `be9399fde1d2a51db4ee955869bcca4b542ec805`.
The Members/Reassign correction and this handoff are committed. New exact-head
[Application34949428644](https://github.com/provena-eng/provena-os/actions/runs/34949428644)
and [Database34949428632](https://github.com/provena-eng/provena-os/actions/runs/34949428632)
show **Database34949428632 fully passed**, but **Application34949428644 failed**.
Repository checks and production200/dev1/Publish12 browser tests all passed,
including the corrected Members/Reassign cases. Sending-release finished6 passed
and5 failed: both lost-Pause readback stories and all three remaining-plan edit
stories failed at `campaign-client-review.spec.ts:109`, with
`Compound campaign request failed`. Every retry failed at that same helper.
Log: `/private/tmp/provena-ci-34949428644-failed.log`.
UI agent is examining the actual attached request-phase metadata and failure
artifacts before changing the synchronizer or product behavior. Distinguish a
cancelled streamed RSC response from a genuinely uncommitted Save/Resume; neither
is yet proven as the cause. Do not increase timeouts or weaken final UI/DB
assertions. No merge or operator update. This is not an overall-timeout failure:
the browser suite explicitly failed at10:04UTC, after13.3m in its Sending lane.
Downloaded artifacts: `/private/tmp/provena-ci-browser-34949428644.nD7aIz`.
All15 attempts show two same-route action POSTs with HTTP200. Thirteen fail
the first stream after the second response has headers; two complete the first
then fail the second stream. None failed before receiving headers. Thus Save
returned enough action data to invoke Resume in every attempt. The current
whole-stream oracle throws before final UI/DB convergence assertions run; those
artifacts alone do not prove Resume's business outcome.
**Cause now reproduced in pinned Next production:** actual SequenceEditor and
RetickDialog issue both actions and converge to saved/resumed UI even when
Chromium reports native `net::ERR_ABORTED` on HTTP200 response streams. One run:
first200 at497ms, second POST503ms, first stream aborted509ms, second200 at611ms,
resumed UI638ms. With a3-second page render both200 streams aborted while the
business UI still converged. The whole-stream-completion oracle is wrong;
no product component change is indicated. UI agent is changing only the helper
to wait for exactly two200 response headers and reject pre-header request
failures, preserving every downstream UI/worker/protected-DB assertion.
Production diagnostic: `/private/tmp/provena-compound-next.UY6vWo`, port3217;
server session2286 is stopped and no3217 listener remains. Its README records
production build/start/audit commands and caveats; no auth/database/provider was
used. Positive/negative corrected-helper checks
now pass: four positive production scenarios and three negatives. Explicit
Resume refusal remains visible; pre-header abort rejects; a truncated second
HTTP200 response passes transport synchronization but fails the independent
resumed-business-state assertion. Scoped lint/types,40 component/browser-contract
tests and11-case release browser discovery pass. Only checked source change is
`apps/web/e2e/campaign-client-review.spec.ts`; all business assertions remain.
Full `pnpm check` passed11,218 tests, lint/types and both builds; session29155
is complete, log
`/private/tmp/provena-sending-stream-oracle-check-20260915.log`.
The fix and this updated handoff are pushed asa5133de4. Query the
actual Git/PR head and require fresh exact-head CI after push. Do not claim the
full browser lane has passed yet.

Previous checkpoint: `e2ac5fc3159319ad17f3e9cb988be544cb5d9f03`.
The single-field Prisma correction is pushed; all migrations through90000 are
committed and immutable. Historical exact-e2ac5fc3 checks:
[Application/browser34943997027](https://github.com/provena-eng/provena-os/actions/runs/34943997027)
and [Database34943997033](https://github.com/provena-eng/provena-os/actions/runs/34943997033).
**Database34943997033 completed successfully** on this exact head: clean setup,
runtime/Auth/worker/prompt checks, all SQL, preceding concurrency tests, drift,
backup recovery, full workflow acceptance and enrollment-control concurrency.
**Application34943997027 failed:** repository checks passed; production browser
tests finished with199 passed and1 failed. `outreach-members.spec.ts:599` expects
`Step 2 of 2` after only the first confirmed send, but70000 deliberately projects
the last proven position (`Step 1 of 2`), not the next unsent position. All three
attempts failed identically. UI agent confirmed the design contract: SS31 pairs
“step2 of3” with “next: step3”. The correction retains first-send progress at1,
explicitly excludes premature completion, and adds reload checks. Do not loosen
the final-send/reply assertions.
Development, Publish and Sending-release browser lanes were not reached on this
head. Do not count them as green. No merge or operator migration/restart.

Latest remote refresh: PR OPEN/MERGEABLE, no unresolved review threads, and no
missing commits from fetched main. These are observations, not merge approval
or a substitute for fresh exact-head checks after the browser correction.

The same review found a reachable UI defect: the unavailable Reassign dialog
derives “received” count from `stepPosition - 1`. With the corrected projection,
this invents zero received after one send, and position alone cannot distinguish
zero sends from one. The correction removes quantified claims from unavailable
mode, retaining known sender/mailbox facts and the explicit capability refusal,
with regression tests. The six-file correction is now complete and focused
checks pass37 tests, types, lint and formatting;15 Members browser cases are
discovered, not executed locally. Full `pnpm check` passed11,218 script/package
tests, lint/types and both provider-free builds; session3244 is complete,
log `/private/tmp/provena-sending-member-progress-check-20260915.log`.
This follow-up is pushed asbe9399fd; query the actual Git/PR head after resuming
and require both new exact-head CI workflows. The preceding
e2ac5fc3 Database success remains historical evidence after another push.
Do not add a fabricated count or enable reassignment.

Exact local browser tests are not safe against the operator stack: the checked
synthetic Auth/fixture helpers hardpin54321/54322. Merely changing a database URL
to55522 does not isolate them. Use current-head CI for the complete authenticated
suite; the55522 reducer/reader journeys are separate evidence, not browser proof.

## Historical CI repairs already completed

Database34942135186 failed at Prisma drift after passing setup, all SQL and
preceding concurrency tests. This was fixed in e2ac5fc3 and is verified by the
fully green Database34943997033 run above. Do not rerun that old diagnosis.
**Cause reproduced at07:48UTC:** the fresh183-migration database places
`sequence_send_plans.anchor_policy_day` before `created_at`/`superseded_at`, as
committed50000 CREATE TABLE specifies. The incremental `sending_final` appended
that column during development, so its physical order—and earlier two local
introspection results—matched the wrong checked Prisma order. Both fresh seeded
pulls were stable; the sole mismatch was this field order. The correction moved
that one field in the Prisma projection. No migration, sanitizer, validator,
database data or runtime behavior changed.
Use `sending_prisma_fresh_qa_20260915` for clean-history Prisma evidence;
`sending_final` remains the SQL regression/ledger fixture, not proof of exact
fresh physical column order. Preserve both and do not rewrite committed50000.
The current checkpoint corrects that one Prisma field. Both fresh seeded
comparisons, pinned validate/format and38 focused tests pass. Full `pnpm check`
also passes11,216 script/package tests, lint/types and both provider-free builds;
session40700 is complete, log
`/private/tmp/provena-sending-prisma-order-check-20260915.log`. Existing projection
unit tests already reject field-order drift. The90000 SQL/restore results remain
valid; no SQL changed. State agent is frozen again. Read the immediate next
action above for current blockers. Any later dirty handoff edits are bookkeeping,
not missing product code.

Both checks for pushed `8c14dda6` **failed during local infrastructure setup**:
Database run `34940228954`, Application run `34940228919`. All migrations through
80000 and both seeds applied successfully; `verifyLocalFoundation` then refused
setup. Neither run reached browser execution. The three new sequence-plan tables
were absent from the backup classification manifest. The actual health gate
reproduced the refusal on owned80000, then passed after the manifest correction:
188 classified tables,176 exported,12 migration-recreated. Restricted backup
reads of all three new tables pass; the temporary role membership rolled back
with no residual grant. Five classification tests, lint and formatting pass.

Independent review then found and fixed a second restoration blocker:
`guard_sequence_send_plan_scope` rejects superseded plans, terminal enrollments
and historical versions on INSERT, including legitimate triggers-enabled
restoration. Forward90000 separates durable historical invariants from
new-command eligibility and defers cross-table graph checks to commit, preserving
immediate identity immutability and all runtime write restrictions. Files:
`20260915090000_restore_sequence_plan_history.sql` and
`115_restore_sequence_plan_history.test.sql`. Root updated source-level
head/inventory references to90000/183 migrations; worker minimum70000 and global
runtime floor08022000 stay unchanged. The frozen source SHA is
`d965aaf479a360925ded770635321112fb94d68fd565da2a887e5452638115b5`.
It is applied to owned `sending_final`; root verified the hash and recorded the
exact canonical migration-ledger entry, preserving all earlier entries. SQL115
passes15 assertions; SQL11285, SQL46199 and SQL11343 also pass. Independent review
found no further defect. All migrations through90000 are committed and immutable.
No merge or operator upgrade
has occurred. Watch session44058 has exited; it is no longer active.

An attempted new `pnpm check` stopped immediately on sandbox tsx IPC `EPERM`,
before any test. Rerun with the approved local execution context after the new
batch is ready. Log: `/private/tmp/provena-sending-backup-check-20260915.log`.
The next full check passed formatting/code/dependency checks but stopped at the
checked-migration inventory because90000 was still untracked (log
`/private/tmp/provena-sending-restore-check-20260915.log`). Registering the new
migration/test with Git intent-to-add fixed the exact schema-bounds check; no
validator was changed. The full rerun passed (exit0), including11,216
script/package tests, lint/types and both provider-free builds. Log:
`/private/tmp/provena-sending-restore-check-20260915-retry.log`.
The backup-tool unit blast-radius suite passed46/46:
`/private/tmp/provena-sending-backup-unit-20260915.log`.

Provider agent created only two NEW disposable restore databases on55522:
`sending_plan_restore_source_qa` and `sending_plan_restore_target_qa`, cloned
from verified-empty `sending_final`. Verify actual existence/state before reuse.
The synthetic nonempty archive failed restoration under the old guard, then the
identical archive restored with90000 using actual `pg_restore --role
provena_migrator --single-transaction --data-only`, all triggers enabled. All176
exported table row counts and full sorted-content digests match. Completed
enrollment, superseded plan, edited-version executions, null sent-slot pointer
and ambiguous fulfillment remain intact. No runtime direct-write grants or
disabled user triggers. Completed at07:27UTC. Private artifacts in worktree
`test-results/`: `sending-plan-restore-proof.cjs`,
`sending-plan-restore-app-data.dump`, `sending-plan-restore-baseline.log`,
`sending-plan-restore-actual.log`, `sending-plan-restore-row-comparison.log`,
`sending-plan-restore-seed.log`. Do not commit them. Nonempty actual archive
verification is manual; checked SQL115 supplies recurring graph/negative
regression coverage. The existing canonical CI backup fixture remains empty for
these new tables. That restoration task is complete; current agent work is
listed in the resume checklist.

The final full SQL sweep passed **145 suites /5962 assertions**, zero failures,
on owned `sending_final`; results
`/private/tmp/provena-plan-sql-20260915.yfILEe/summary.json` and adjacent TAP files.
Sessions14288 and42059 are complete. The verified batch is pushed. Next: wait
for current-head CI, then address the remaining local UI/rollout checklist.

At07:35UTC, all three actual restricted-command/DB/production-worker/protected
UI-reader journeys passed again on90000:2→3,3→2 and follow-up day7. Transport
was injected; no actual email/provider call. Log:
`/private/tmp/provena-edited-followup-90000-20260915.log`.
Owned `sending_browser_bridge_qa` now has the full90000 migration applied;
its runner ledger has not yet been extended to90000. Use `sending_final` for
canonical-ledger evidence, not the bridge. The subsequent full Database CI is
green; Application's current blocker is documented at the top of this guide.

Existing private restart helper `test-results/local-server-cutover.mts` is
historical reference only: its pinned PIDs, previous worktree and migration list
are stale. **Do not execute it as-is.** Latest read-only port observation found
web PID72961 and workflows PID72962; re-resolve and verify their identity before
any restart. Preserve private configuration without printing values, force no
gate open, and take/verify a new local backup before the separately approved
non-reset migration. The worker may currently fail schema readiness because the
operator database still ends at14060000. No repair has been applied there.

New private helper `test-results/sending-local-update.mts` currently supports
**inspect only**, not cutover. Its read-only inspection passed: exact web/workflow
process+working-directory identity, valid privately reconstructed configuration,
both release gates false, workflow Instantly key present, both operator revision
ledgers14060000. Web readiness200; workflows503 while below its current70000
minimum. Environment files are still in
`/private/tmp/provena-sending-not-dispatched-successor/apps/{web,workflows}/.env.local`,
overridden by captured current launcher environments, not in the QA worktree.
Current child PIDs72961/72962, launcher PIDs72947/72948. Values were neither
printed nor persisted; no backup, migration, restart or provider request yet.
The helper refuses changed identity or target/gate mismatch. Verify again before
any authorized cutover; do not assume these PIDs remain valid indefinitely.
An additional read-only count found0 pending/processing Sending order outbox
events,0 failed/dead-lettered order events and1 succeeded order event. No
payloads/addresses/IDs were read. Recheck pending paid intent before restart;
this count is not blanket authorization for a new order.

Chrome preflight also passed: reused the existing `browser` binding, created
`sendingLocalTab`, and loaded `http://127.0.0.1:3000/roles`. Existing operator
sign-in survives and the persisted Roles page renders. No login assistance was
needed, and no UI mutation occurred. This is entry/auth verification, not a
claim that local Sending state transitions are verified before the pending
database update. Reuse the browser/tab binding; if the tab closes, obtain a
fresh tab from the same browser without reselecting or reading browser storage.

## Working copy and authority

- Work in `/private/tmp/provena-sending-deep-qa`, branch `fix/sending-deep-qa`.
  The original checkout is a dirty, older planning branch: preserve its changes.
- PR: <https://github.com/provena-eng/provena-os/pull/473>. Read its current head
  and compare local `git log`/`git status`; do not assume a historical CI run is
  current. Latest fetched main is `e37f3063bfc295424b0064fb9940854758ac416e`.
  Core fixes are checkpointed in **`59f11211f108e8a6564c118e10b333b0ecadfcd0`**.
  The verified80000/response-synchronization follow-up is now committed and
  pushed as **`8c14dda6ae001afd5a7c9cdc9892c2f32f89d9d7`**. Only later handoff
  bookkeeping may be uncommitted. Preserve it when resuming.
- User authorizes implementation, relevant local gates, commits/pushes/PRs, and
  verified merges. No merge has happened. Do not merge failing or unverified code.
- User explicitly approved disposable QA database/container lifecycle and
  test-only role membership changes, preserving pre-existing non-test grants.
- User explicitly approved a **backup first**, non-reset migration of the
  existing local database and local app restart **after disposable tests and CI
  pass**. This has not happened for this batch. Preserve all operator data.
- Live sender and recipient are restricted to the two exact operator addresses
  recorded outside Git in `/private/tmp/provena-sending-qa-private-scope.md`.
  That file contains no credentials. Do not invent aliases or send to
  queued real candidates. Live sending release stays disabled until its separate
  safety prerequisites pass. No new purchases or hosted changes overnight.

## Current batch

Committed migrations through `20260915040000` fix ambiguous/pending controls,
completion recovery, exact authority and activation admission. New forward
migrations (do not rewrite committed migrations):

1. `20260915050000_replan_remaining_sequence_steps.sql`: revisioned remaining
   plans for edited Resume, immutable sent history, logical slot fulfillment,
   corrected calendar-day estimates, terminal-Stop future reservation cleanup,
   and reply/day-settlement lock ordering.
2. `20260915060000_attribute_resumed_sequence_sends.sql`: exact historical
   payload attribution, provider-position proof and original first-send subject
   inheritance. Identical versions may remain ambiguous without double-counting.
3. `20260915070000_project_current_sequence_plan_progress.sql`: protected Members
   reader projects current plan totals and last proven position.

Application/provider fixes preserve HTML-only outbound API bodies and settle
first-send plus follow-up evidence from one history page. The day-control
repository now saves the full serialized payload metadata, as Launch already did.
Prisma, compatibility, inventory and docs are updated. The checkpoint's head was
`20260915070000`; worker minimum remains70000 and global runtime floor08022000.

### Current work after the checkpoint

The browser artifact investigation reproduced a real status-reader defect even
after the worker successfully completed Resume: the provider was active with
current version/generation and confirmed authorization, but the linked
`authorize_day/configure_day` transition remained pending. The protected read
therefore correctly refused to display Live (`authorizationWindow=false`).

State agent finished forward migration80000
`20260915080000_confirm_resumed_sending_day_projection.sql` and SQL114. It
finalizes the exact referenced day-authorization transition only when confirmed
current activation and configured-day receipts prove matching provider,
generation, version, day and unexpired window; repair only already-confirmed
eligible records with the same evidence. Keep the reader's state fence intact.
No provider call or new worker API. Root updated inventory/head80000;
worker minimum stays70000 and global floor08022000. Final source SHA:
`bc3b965b6e5f69fab7653dcf49a3f865047ef2c8a3ff97cd1aacad64a286b0eb`.
Independent review passed after adding deleted-mapping, final-clock and immutable
requested-snapshot/hash guards. SQL11438/38 passed. **Final full SQL sweep now
passes144 suites /5947 assertions**; evidence:
`/private/tmp/provena-plan-sql-20260915.o6foMn/summary.json`. Migration inventory43,
schema compatibility13, authority/catalog checks and formatting passed.
The80000 canonical ledger was explicitly reconciled after the reviewed helper
delta: its actual `pg_proc` body/owner/security and every unchanged statement were
verified first. Final ledger matches the source above. No operator change.

UI agent investigated the paused-after-save compound action failure. CI
screenshots show proposed copy saved but the campaign still paused and controls
pending/disabled. A temporary actual-component Next diagnostic completes with
real time, clock advancement and in-flight refresh. Two deliberately slow
actions reproduce that intermediate screen beyond5 seconds, then finish at
about6.1 seconds. This demonstrates an insufficient assertion deadline is
possible, not definitive evidence of the old CI timing. The pushed follow-up adds
bounded full Server Action response synchronization, preserving exact UI-state
assertions and redacted phase/status/duration-only failure diagnostics.
Diagnostic app: `/private/tmp/provena-compound-next.UY6vWo`; its private README
retains commands/findings. Port3217 server is stopped. No auth, database or
provider calls there. The exact checked synchronizer passed four success cases,
a controlled refusal and an aborted request. Scoped UI tests93/93, lint/types,
formatting and11-case discovery passed; full authenticated execution awaits CI.
All three strict80000 real-DB journeys passed again through the actual checked
UI helper/parser and restricted web read. Canonical80000 reply-concurrency and
SQL11438/38 also passed on55523, with exact test grant cleanup complete.
Artifacts: `/private/tmp/provena-ci-browser-34932840259.KzYjZY` (no traces were
captured by the existing config). The pushed fixture also adds protected read-model
assertions to the actual worker journey fixture so write-only success cannot
mask a stale UI projection again.

## Evidence and open failures

- New SQL112: **85 assertions passed**; SQL113: **43 passed**. Provider-focused
  SQL49/64/105/106/107/113 previously passed474 assertions; all are included in
  the final full sweep below with the strengthened113 assertions.
- Three real-command/DB/worker journeys with an injected provider passed:
  2→3 steps, 3→2 steps, and day-seven rescheduling. They retain original history,
  use edited follow-up bodies with original thread subject, and complete at the
  correct current final step. All three passed again on final migrations at
  2026-09-15 06:36 UTC and again on90000. New Sending-release browser cases
  have not executed successfully on the current head; see the blocker above.
- Initial incremental Prisma pulls matched but missed clean-history field order.
  The later fresh replay and green Database CI supersede that limited evidence.
- Canonical Sending admission concurrency harness passed on owned port55523.
- A genuine reply/day-settlement deadlock was reproduced, repaired and passed
  in both orders. The checked canonical reply-handoff harness passed on owned
  port55523, including the new race and health/desired-state fencing. Scripts
  lint/typecheck passed. Final accounting/Member Resume deltas are also synced
  and the canonical harness passed again; test-added role grants were restored.
- The first full `pnpm check` failed **two application tests** in
  `test/sending/send-observation.test.ts` after multipass recovery. Initial log:
  `/private/tmp/provena-sending-plan-check-20260915.log`. Both are fixed;
  the subsequent **full `pnpm check` passed**, including 11,216 script/package
  tests, lint/types and both provider-free builds. Passing log:
  `/private/tmp/provena-sending-plan-check-20260915-retry.log`.
- An earlier SQL sweep completed:143 files,5878 passing assertions,3 failing
  suites. Artifacts: `/private/tmp/provena-plan-sql-20260915.zGeMl6/summary.json`
  and per-suite TAP files. Suite01 needed the missing canonical ledger entries;
  suite03's exact table/FK inventory was updated. **Suite46 exposed a real
  capacity regression:** grouping planned reservations by logical slot discarded
  distinct physical retry attempts. The correction now passes suite46 **199/199**
  and suite112 **74/74**, including retaining separate retries through replan and
  one slot fulfillment. The later full sweep is green, as recorded below.
- Independent review found and fixed another real seam: after an edited campaign Resume,
  the Member Resume eligibility predicate compared original enrollment copy to
  newly launched copy and blocked otherwise safe recovery. Exact-current-plan
  eligibility now passes protected request → worker claim → dispatch → scoped
  confirmation, with health/stale-plan negatives and immutable original identity.
  Suite112 now passes85 assertions. Existing health, reply, suppression and
  current-provider fences remain. Migration contracts11/11 passed.
- The final all-SQL rerun reached143 files/5906 passing assertions/one failing
  assertion: suite113 still filtered old `slot:` obligation keys, although the
  corrected physical contract is `reservation:<execution>`. Both agents confirmed
  the stale filter. Provider agent replaced it with stronger scoped checks:
  attempted position2 retained and future position3 released. No migration or
  ledger change is needed. Artifact directory:
  `/private/tmp/provena-plan-sql-20260915.pnX4iC`.
- **Earlier full SQL suite passed:143 suites /5909 assertions**, after correcting
  that obsolete test filter and adding explicit physical reservation checks.
  Final evidence: `/private/tmp/provena-plan-sql-20260915.SagKLG/summary.json`
  plus all per-suite TAP files. No migration changed for the test correction.
- Old pushed HEAD Database CI34932840255 failed an invalid test fixture
  (`provider_campaigns_mapping_state_check`). The fixture is fixed locally and
  canonical harness passed. Old HEAD Application CI34932840259 **failed**:
  production200/dev1/Publish12 passed; Sending6 passed and two lost-Pause
  readback browser cases failed. `expectPendingResume` could not find the pending
  description; normal-case retries also found0 Live badges instead of2 after
  worker confirmation. These led to80000 and the compound-response test
  correction above. Log: `/private/tmp/provena-ci-34932840259-failed.log`.
  Neither old run proves this batch, and the PR is still not merge-ready.

## Environments — do not confuse these

- **Operator**: Supabase ports54321/54322, container
  `supabase_db_provena-os-4d590f91f50088ef0e269e16032f1`, schema14060000.
  Never reset. Web3000/workflows3001/Inngest8288 previously started from QA
  worktree. Credentials belong to private process/configuration; never print them.
  Current worker source requires70000 while this DB is still14060000, so a newly
  loaded worker can fail schema readiness until the approved post-CI migration.
  Do not misdiagnose that as a missing Instantly key or weaken the schema guard.
- **Owned QA**: `provena-sending-qa-20260914`, port55522. `sending_final` is the
  clean rollback test DB with latest90000 function definitions. Canonical
  migration ledger now contains exact sources through90000; all three runtime
  floors verified08022000. Do not rerun source or overwrite that ledger.
  `sending_browser_bridge_qa` retains synthetic journey evidence. Its `postgres`
  database is older and contains canary fixtures; do not treat it as clean head.
- **Owned canonical clone**: `provena-sending-admission-qa-20260915`, port55523,
  label `provena.qa=sending-admission-20260915`. Created solely for canonical
  concurrency/Prisma checks. All34 affected final function definitions/owners/
  ACLs are synced. Its migration ledger is not the fully canonical replay
  evidence; use `sending_final` for that.
- Exact test-added postgres-grantor memberships were removed from owned55522;
  existing supabase_admin-grantor edges were preserved and verified.

## Resume checklist

Current checkpoint and CI are at the top of this file. The8c14 and7a8c runs
are historical evidence only. Freshly
query GitHub when resuming; do not trust an old watcher or badge.

1. Read repository/nested instructions and this audit. Inspect `git status`;
   preserve later handoff bookkeeping. Check current agent status before reuse:
   state owns the final90000/115 fix, provider owns the actual archive proof,
   UI has completed both the six-file correction and the production-reproduced
   stream-oracle correction; it is idle. Provider and state agents have prepared
   private full-local backup/restore and migration/restart helpers. Root read
   both completely and requested two final refinements: persist only app-scoped
   effective configuration, and rehearse the exact upgrade on a separate restored
   QA database without altering the baseline restore proof. Both refinements are
   complete and root-reviewed; final hashes are below. Neither
   may execute capture/restore/operator/service mutations before root review and
   green CI. Preparation is not executed backup or migration evidence.
   No agent may change the operator database while browser CI is red.
   All migrations through90000 are committed and immutable.
2. Full SQL sweep is green; preserve its final evidence. If SQL changes, use
   `/private/tmp/provena-run-plan-sql-sweep.sh` to run every checked SQL suite on
   owned `sending_final` and retain TAP failures as well as process exit codes.
   Do not mutate that DB during a sweep. No test process is currently running.
3. Watch current exact-a5133de4 browser CI. The compound-action diagnosis and
   correction are complete and pushed. The
   reproduced day-authorization defect is fixed; compound action tests now await
   exactly two HTTP200 response headers, reject pre-header transport failures,
   and retain all independent business-state assertions. Member Resume,
   canonical concurrency and fresh three-story DI checks passed. Full repository
   checks passed after the application correction. Toolchain: Node24.19.0 /
   pnpm11.24.0. Node location:
   `/Users/tharsihanariyanayagam/.local/share/fnm/node-versions/v24.19.0/installation/bin`.
4. Ledger bookkeeping through90000 is complete for `sending_final`. The private helper
   `/private/tmp/provena-sending-final-ledger-only.cjs` can verify it read-only
   with `node --import tsx ...` (no `--apply`). It refuses differing existing
   entries. All migrations through90000 are committed and immutable. Never silently relabel an unverified
   DB. Do not use an old helper that reruns source.
5. The90000 historical restore correction, actual archive proof, manifest fix,
   full SQL sweep, repository check and three final DI journeys are complete.
   Wait for **current-head** Application/browser and Database CI, inspect
   comments, and fix any actual failures with a new verified batch. Do not
   restart passing CI just to commit interim handoff status.
6. Only after green verification/review, assess current merge instructions. Perform the
   approved backup-first local migration/restart, without resetting and with
   live release disabled. Verify the actual local UI and Members convergence.
7. Update this file after each milestone. Record exact revision, tests, local
   schema, gates, remaining limitations and resource cleanup before stopping.

## Operator migration — blocked, not performed

Two full private backup captures exist; neither passed restoration. Their exact
failure history and the676-FK audit are above. Do not mistake a readable archive
or a helper's generated plan for a successful restore. The operator is unchanged
at14060000. Baseline web readiness is200; workflows reports503/schema_incompatible
because current worker code requires70000. That failure response omits schema
fields. APP_VERSION is not a readiness field; verify process configuration.

The ignored helpers in `test-results/` are reference material, not ready-to-run
commands: `sending-local-update.mts`, `sending-local-upgrade-preflight.mts`,
`sending-local-full-backup.cjs`, and `sending-local-post-proof-upgrade.mts`.
Their process/head/checksum pins must be refreshed and reviewed after approval.
The still older `local-server-cutover.mts` has no backup and nonfatal readiness
checks; never use it unchanged. Exact nine-migration transaction SHA at a5133de4:
`0273743f58d80fb27a6a0d7ab6258c3500448c87e040993adc72ae5447ca315e`.

After the specific preservation decision, any approved repair, and fresh
exact-head CI/review:

1. Revalidate pinned processes, configuration, release=false, exact old schema
   and ledger14060000, all nine committed migration sources and existing prefix.
2. Capture private configuration in memory and quiesce only the verified owned
   apps. Take a mode0600 full PostgreSQL custom archive including Auth and ledger;
   preserve private configuration and Storage bytes separately. Do not print
   secrets or product rows. Verify archive readability/checksum and restore into
   a new disposable database, comparing data digests/counts and rehearsing upgrade.
   Current production backup command is unsuitable unchanged: it requires the
   latest schema and its recovery intentionally clears Auth bindings.
3. Apply10000–90000 plus exact canonical statement-array ledger inserts in one
   outer transaction, using `splitSupabaseSql`, rechecking old head inside it and
   retaining migration role/timeout semantics. No reset, seed or provisioning.
4. SQL rollback permits restarting the prior apps. Successful commit requires
   compatible new code; never restart an old max14060000 runtime against90000.
   Post-commit failure needs forward repair or separately approved restoration.
5. Require authenticated readiness success from both apps, schema/max90000,
   expected code identity and preserved release=false. Treat readiness timeout
   as failure. Verify ledger/data preservation and authenticated UI/reload.

Managed Auth/REST/Storage must remain running. Storage has1 object in3 buckets;
its bytes are included privately in both captures. Vault has0 rows; future
capture must refuse an unexpected nonempty Vault rather than collect root-key
material. Preserve all old captures and original constraint states. Do not run
`pnpm local:setup` against the operator stack.

## What cannot yet be called proven

Earlier actual sends established one delivered message/reply-stop and an
accelerated two-step same-thread completion. One first message landed in spam;
the later canary was observed in Inbox. This is not a warmed-domain or reliable
inbox-placement guarantee. Both canaries ended paused. This batch's reread was
read-only: HTML-only bodies and inherited follow-up subjects were confirmed;
no new email, order or paid call was made.

Ordinary elapsed-day provider behavior and release capabilities remain separate
unverified prerequisites: all-step/carryover counting, timezone reset, same-day
preservation, unattended expiry, unfinished reopening, stale fencing and
seven-zero-day restart. Fake clocks and accelerated canaries cannot establish
those facts. Do not manufacture capability evidence or unlock general release.
The separate Triage product is not implemented by this work; its context is in
[the Triage handoff](triage/outreach-handoff.md).

A bounded Sep15 read of the exact paused two-step canary found2 total sends,
1 completed lead and0 replies, unchanged schedule/limit, and no new analytics
day row. Its sending-status “today” counter was cached/stale. The sender's
warmup remained off with score0. This confirms persisted paused/completed
state, **not** daily reset, unattended expiry or warmed readiness. No provider
or database write, email, purchase, or capability promotion occurred. Private
read helper: `test-results/sending-midnight-readonly.mts` (do not commit).
