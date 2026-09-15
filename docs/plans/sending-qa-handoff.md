# Sending QA — restart here

Last updated: 2026-09-15. **QA is active, not signed off.** This is the concise
restart record; [the detailed audit](sending-deep-qa.md) retains earlier evidence.

## Working copy and authority

- Work in `/private/tmp/provena-sending-deep-qa`, branch `fix/sending-deep-qa`.
  The original checkout is a dirty, older planning branch: preserve its changes.
- PR: <https://github.com/provena-eng/provena-os/pull/473>. Last pushed HEAD
  `ad887d93ca3629c2ca3db3f6d896ac405489863e`, incorporating main
  `e37f3063bfc295424b0064fb9940854758ac416e`. New fixes below are **uncommitted**.
- User authorizes implementation, relevant local gates, commits/pushes/PRs, and
  verified merges. No merge has happened. Do not merge failing or unverified code.
- User explicitly approved disposable QA database/container lifecycle and
  test-only role membership changes, preserving pre-existing non-test grants.
- User explicitly approved a **backup first**, non-reset migration of the
  existing local database and local app restart **after disposable tests and CI
  pass**. This has not happened for this batch. Preserve all operator data.
- Live sender and recipient are restricted to the two exact operator addresses
  already recorded in the private session. Do not invent aliases or send to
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
Prisma, compatibility, inventory and docs are updated. Worker minimum/head is
`20260915070000`; global runtime floor remains `20260908022000`.

## Evidence and open failures

- New SQL112: **85 assertions passed**; SQL113: **43 passed**. Provider-focused
  SQL49/64/105/106/107/113: **474 passed**. Full current sweep is still pending.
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
- Full current SQL sweep completed:143 files,5878 passing assertions,3 failing
  suites. Artifacts: `/private/tmp/provena-plan-sql-20260915.zGeMl6/summary.json`
  and per-suite TAP files. Suite01 needs the missing canonical ledger entries;
  suite03's exact table/FK inventory was updated. **Suite46 exposed a real
  capacity regression:** grouping planned reservations by logical slot discarded
  distinct physical retry attempts. The correction now passes suite46 **199/199**
  and suite112 **74/74**, including retaining separate retries through replan and
  one slot fulfillment. A full final sweep is still required.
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
  the stale filter. Provider agent is replacing it with stronger scoped checks:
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
- **Owned QA**: `provena-sending-qa-20260914`, port55522. `sending_final` is the
  clean rollback test DB with latest50000–70000 function definitions. Canonical
  migration ledger now contains all three exact split sources; all three runtime
  floors verified08022000. Do not rerun source or overwrite that ledger.
  `sending_browser_bridge_qa` retains synthetic journey evidence. Its `postgres`
  database is older and contains canary fixtures; do not treat it as clean head.
- **Owned canonical clone**: `provena-sending-admission-qa-20260915`, port55523,
  label `provena.qa=sending-admission-20260915`. Created solely for canonical
  concurrency/Prisma checks. May need the latest state deltas synced before use.
- Exact test-added postgres-grantor memberships were removed from owned55522;
  existing supabase_admin-grantor edges were preserved and verified.

## Resume checklist

1. Read repository/nested instructions and this audit. Inspect `git status`;
   preserve the unfinished batch. Ask existing agents for their latest results:
   `state_qa` finished50000/112 capacity and reply concurrency harness;
   `provider_qa` finished the113 fixture correction; `ui_qa` owns the newly
   observed old-head browser CI failures. All migration sources are frozen.
2. Full SQL sweep is now green; preserve its final evidence. The
   prior functions cell881 was terminated without usable results; the replacement
   persisted artifacts above and has finished. Rerun every
   `supabase/tests/*.test.sql` against owned
   `sending_final` using `psql -X -qAt -v ON_ERROR_STOP=1`, capturing TAP failures
   as well as process exit codes. Do not mutate that DB during the sweep.
3. Diagnose/fix the two actual browser CI failures before the next push. Member Resume,
   canonical concurrency and fresh three-story DI checks passed. Full repository
   checks passed after the application correction. Toolchain: Node24.19.0 /
   pnpm11.24.0. Node location:
   `/Users/tharsihanariyanayagam/.local/share/fnm/node-versions/v24.19.0/installation/bin`.
4. Ledger bookkeeping is complete. The private helper
   `/private/tmp/provena-sending-final-ledger-only.cjs` can verify it read-only
   with `node --import tsx ...` (no `--apply`). It refuses differing existing
   entries. If migration source changes again before committing, explicitly
   reconcile a disposable schema/rebuild and ledger; never silently relabel an
   unverified DB. Do not use an old helper that reruns source.
5. Review the full diff, refresh audit counts, commit the coherent batch and
   fetch/integrate current main. Push PR473; run and wait for **new exact-head**
   Application/browser and Database CI, inspect comments, fix actual failures.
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
