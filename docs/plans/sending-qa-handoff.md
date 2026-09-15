# Sending QA — restart here

Last updated: 2026-09-15. **QA is active, not signed off.** This is the concise
restart record; [the detailed audit](sending-deep-qa.md) retains earlier evidence.

## Immediate next action

**Latest pushed checkpoint: `7a8c679117a45800d4f31a6e10066fca5564cf80`.**
All fixes through90000 are committed and immutable. Fresh current-head checks:
[Application/browser34942135152](https://github.com/provena-eng/provena-os/actions/runs/34942135152)
and [Database34942135186](https://github.com/provena-eng/provena-os/actions/runs/34942135186).
Database34942135186 **failed at `db:drift` with `failure: prisma`** after passing
setup, all SQL and the preceding concurrency tests. Application34942135152
passed setup and is still running; watch session27131. State agent is diagnosing
the exact canonical two-seed app/Auth enrichment/sanitization comparison against
owned QA, without weakening its strict operator-port guard. Root reproduced the
exact pinned validate/format preflight: both pass and leave checked schema
unchanged; workspace cleanup passes. No projection fix is yet identified or
made. Exact local two-pass seeded app/Auth introspection, sanitization and
comparison also pass on owned90000. State agent is replaying all183 committed
migrations from template0 in NEW owned55522 database
`sending_prisma_fresh_qa_20260915`, using the checked managed-catalog recovery
bootstrap, to test fresh-history parity (not a clone of `sending_final`). Verify
its actual state before reuse. No existing database or role grants are changed.
Later Database recovery/workflow checks were skipped, not passed.
**Cause reproduced at07:48UTC:** the fresh183-migration database places
`sequence_send_plans.anchor_policy_day` before `created_at`/`superseded_at`, as
committed50000 CREATE TABLE specifies. The incremental `sending_final` appended
that column during development, so its physical order—and earlier two local
introspection results—matched the wrong checked Prisma order. Both fresh seeded
pulls are stable; the sole mismatch is this field order. State agent is moving
that one field in the Prisma projection and verifying it. No migration,
sanitizer, validator, database data or runtime behavior needs changing.
Use `sending_prisma_fresh_qa_20260915` for clean-history Prisma evidence;
`sending_final` remains the SQL regression/ledger fixture, not proof of exact
fresh physical column order. Preserve both and do not rewrite committed50000.
The current checkpoint corrects that one Prisma field. Both fresh seeded
comparisons, pinned validate/format and38 focused tests pass. Full `pnpm check`
also passes11,216 script/package tests, lint/types and both provider-free builds;
session40700 is complete, log
`/private/tmp/provena-sending-prisma-order-check-20260915.log`. Existing projection
unit tests already reject field-order drift. Inspect current `git log`/PR head
and wait for the new exact-head CI after this correction is pushed; do not
attribute7a8c6791's old runs to it. The90000 SQL/restore results remain valid;
no SQL changed. State agent is frozen again.
PR is OPEN/MERGEABLE and the latest
unresolved-thread query was empty. No merge or operator upgrade. The preceding
failed runs and how they were repaired are recorded below. Any later dirty
handoff edits are bookkeeping, not missing product code.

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
these new tables. Provider/UI agents are frozen. State agent has resumed only
the new Prisma-drift diagnosis described above.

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
canonical-ledger evidence, not the bridge. Fresh Database CI has passed the
previously failing setup and reached worker-access checks; Application CI is
still progressing. Query GitHub for the current status.

Existing private restart helper `test-results/local-server-cutover.mts` is
historical reference only: its pinned PIDs, previous worktree and migration list
are stale. **Do not execute it as-is.** Latest read-only port observation found
web PID72961 and workflows PID72962; re-resolve and verify their identity before
any restart. Preserve private configuration without printing values, force no
gate open, and take/verify a new local backup before the separately approved
non-reset migration. The worker may currently fail schema readiness because the
operator database still ends at14060000. No repair has been applied there.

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
  2026-09-15 06:36 UTC. **New browser cases have not executed yet.**
- Two independent Prisma introspections matched. Projection tests: 29 passed.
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
- **Final full SQL suite passed:143 suites /5909 assertions**, after correcting
  that obsolete test filter and adding explicit physical reservation checks.
  Final evidence: `/private/tmp/provena-plan-sql-20260915.SagKLG/summary.json`
  plus all per-suite TAP files. No migration changed for the test correction.
- Old pushed HEAD Database CI34932840255 failed an invalid test fixture
  (`provider_campaigns_mapping_state_check`). The fixture is fixed locally and
  canonical harness passed. Old HEAD Application CI34932840259 **failed**:
  production200/dev1/Publish12 passed; Sending6 passed and two lost-Pause
  readback browser cases failed. `expectPendingResume` could not find the pending
  description; normal-case retries also found0 Live badges instead of2 after
  worker confirmation. UI agent is diagnosing actual artifacts before changing
  code or expectations. Log: `/private/tmp/provena-ci-34932840259-failed.log`.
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

Current CI is for pushed7a8c6791; use the two latest run links at the top of this
file. The8c14 runs failed at setup and are historical evidence only. Freshly
query GitHub when resuming; do not trust an old watcher or badge.

1. Read repository/nested instructions and this audit. Inspect `git status`;
   preserve later handoff bookkeeping. All agents finished and are frozen:
   state owns the final90000/115 fix, provider owns the actual archive proof,
   UI owns the previously pushed compound-action synchronization correction.
   All migrations through90000 are committed and immutable.
2. Full SQL sweep is green; preserve its final evidence. If SQL changes, use
   `/private/tmp/provena-run-plan-sql-sweep.sh` to run every checked SQL suite on
   owned `sending_final` and retain TAP failures as well as process exit codes.
   Do not mutate that DB during a sweep. No test process is currently running.
3. Watch and inspect fresh exact-head browser CI; the follow-up is pushed. The
   reproduced day-authorization defect is fixed; compound action tests now await
   full responses before retaining the same state assertions. Member Resume,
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
6. Only after green verification/review, merge if warranted. Then perform the
   approved backup-first local migration/restart, without resetting and with
   live release disabled. Verify the actual local UI and Members convergence.
7. Update this file after each milestone. Record exact revision, tests, local
   schema, gates, remaining limitations and resource cleanup before stopping.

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
