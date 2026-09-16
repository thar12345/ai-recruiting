# Sending QA — restart here

Last updated: 2026-09-16 UTC. **QA is active, not signed off.** This is the concise
restart record; [the detailed audit](sending-deep-qa.md) retains earlier evidence.

## Current status and immediate next action

The [Sending merge integration record](sending-merge-integration.md) describes
the reviewed source and migration identity correction. The user approved
**#473 → #477 → #480** in that order. The linked GitHub PRs record the authoritative
merge state, final commit and current checks; deployment, operator upgrades and
general release activation remain separate.

The combined source at `a784120159f3c3f94cfc249621f7ee9d2cdc8554` passed 11,362
local tests, both builds, 226 browser cases and 147 SQL suites / 6,078 assertions,
including recovery, concurrency and workflow acceptance. Later parent refreshes
must pass checks for their own heads before merging. Known stream-closure
warnings remain documented; successful CI is not an error-free-log claim.

The integrated source contains **186 distinct migrations**, with schema head,
worker minimum and global runtime floor `20260916140000`, and web minimum
`20260915070000`. Main's Company migration keeps `20260915070000`; Sending's
historical projection migration uses `20260915070001`. Its old number in the
records below describes historical source, not the integrated migration map.

For Triage, use `main` after the three PRs are merged and its checks pass, in a
separate worktree and development database. The
[Triage handoff](triage/outreach-handoff.md) defines the existing producer and
what Triage still owns. Remaining live-provider acceptance continues separately.

The operator remains frozen at **`b2784d60`, schema `20260915090000`**, with
ordinary release disabled. Its old migration ledger and the active one-email
continuation are unchanged. Do not replay integrated migrations against that
operator: its divergent historical `20260915070000` identity requires a separate
reviewed backup-first reconciliation. The canonical private handoff in
`/private/tmp/provena-sending-deep-qa` owns live process/evidence details.

## Dated QA evidence before merge integration

The September 15–16 entries below preserve the sequence of QA findings and
repairs. Their then-current branch heads, check status, no-merge instructions,
old `70000` revisions and runtime pins are historical. The current integration
plan and authorization above supersede those status instructions; the detailed
provider evidence and its stated limitations remain valid for their exact runs.

### September 16: shared history-budget repair and remaining live check

Head `99914212` passed both exact-head GitHub workflows: Application35075782833
(226 browser cases) and Database35075782874 (145 SQL suites /5,962 assertions,
plus concurrency, recovery and worker acceptance). These results supersede the
earlier navigation-fixture failure. They do not validate the new repair below.

The next repair enforces the accepted shared twenty-per-minute history-read
budget across runs. Each page requires worker-only database admission against
a rolling connection-scoped allowance; denied admission preserves its cursor.
Numeric and HTTP-date retry guidance is retained, and missing/invalid guidance
gets a durable sixty-second fallback. Revision `20260916140000` raises the
runtime floor to prevent old workers bypassing admission. Deploying it requires
a coordinated upgrade; the frozen operator has not been migrated. The reviewed
migration passed all25 SQL assertions in a marked disposable clone. Full `pnpm check` passed with11,340 tests and both production builds.
The concurrent proof held24 distinct workers on the shared budget, admitted20
and deferred4; a new claim could not reset it, and a lease that expired during
the lock wait was refused without changing page progress. Exact-head CI must run
again after publication. See the private `sending-history-budget-review.md`.

The approved first September16 email was verified in Gmail Inbox and provider
history, including exact content and closing. History polling received HTTP429;
cleanup confirmed the campaign paused. The old private validator also required
unsupported equality between distinct lead-execution and message-occurrence
timestamps. Both raw values remain preserved; no production equality contract
was found. The original uninterrupted expiry experiment is incomplete.

A separately reviewed single-use continuation is running and waiting until
September17 13:30:38 UTC for paused edit/renew/resume and the one remaining email.
It preserves the exact first message and thread, allows four remaining physical
mutations, and independently pauses afterward. All40 targeted local tests passed.
It does not prove unattended expiry or enable general release. The canonical
local handoff in `/private/tmp/provena-sending-deep-qa` owns active process and
evidence details; historical controller descriptions below are not current.

### Current authorization: continue routine QA and GitHub updates

The user explicitly approved pushing reviewed commit `b416030d` and opening its
draft PR, then instructed: "you gotta stop asking me to approve shit. Ur lucky I
was awake". Root acknowledged ongoing authorization for subsequent QA fixes,
branch updates, draft PRs and CI in this same scope. Do not re-ask for those
routine continuation steps. PR480 is open against `fix/sending-zero-readiness`:
https://github.com/provena-eng/provena-os/pull/480 . No merge/deployment occurred.
The user then explicitly authorized overnight continuation: "I approve of
whatever you might ask me overnight", while prioritizing correct CPL sending
journeys and a usable Triage implementation handoff when they wake up. Carry
that approval forward for necessary work within this Sending QA scope rather
than stopping for repeated routine approvals. It is not a reason to expand the
task or the approved sender/recipient experiment.
The previous automatic-review push rejection is resolved by that explicit
approval; keep the already-authorized live canary and operator boundaries.

### September 16 reviewed fixes and verification

Worktree `/private/tmp/provena-sending-unsaved-navigation`, branch
`fix/sending-unsaved-navigation`, contains the combined reviewed fixes:

- `b416030d`: internal-link unsaved-copy confirmation and post-admission sending
  safety recheck. Published to draft PR480; 11,248 local tests and both builds
  passed. Database CI35067732251 passed; CI35067732161 was cancelled for that
  earlier head. Later exact-head results are recorded above.
- `ad93cee7`: real-driver bigint decoding and `not_dispatched` terminal replay.
  Full repository check passed 11,293 tests and both production builds.
- `26a23c00`: Member-scoped in-memory sequence drafts survive browser history,
  retain the original save fences and refused input, and clear on successful
  Save, explicit Discard or workspace/Member change. Independent review passed.
  Final combined `pnpm check` passed at `26a23c00`: 11,306 tests, formatting,
  lint, architecture, types and both provider-free production builds. The
  combined update is published at `a099f5c74b51026df3944edbc2093658b50a7098`
  (the final commit updates handoff docs only). Exact-head CI35071111058 and
  Database35071111033 are the required checks. Database35071111033 passed;
  CI35071111058 failed its two new navigation cases (200 existing production
  cases passed; later development/Publish/Sending groups did not run). Both
  reached a Role Overview error because the shared approved-Brain fixture wrote
  empty coverage JSON, which the real A2 reader correctly rejects. The narrow
  fixture repair now supplies all nine typed coverage keys in both approved
  fixture constructors, and the tests require the real Overview body and visible
  navigation. Independent review, scoped checks and full `pnpm check` passed:
  11,306 tests and both builds. The correction was published at `99914212`;
  exact-head browser and database CI both passed. No product guard was
  changed. Evidence: `test-results/sending-navigation-fixture-repair-proof.json`. Database CI
  passed145 SQL suites/5,962 assertions plus concurrency, recovery and workflow
  acceptance. Its ten stream-cancellation warnings match the prior b2784d60
  sourcing acceptance baseline; no new Sending/shared-layout regression was
  evidenced. Individual request URLs are absent, so no blanket clean-log claim
  is made. Review: fix worktree `test-results/sending-ci-warning-review.md`.

| Check                                                | Current result                                                                                                                                                                                                      | Remaining work                                                                                         |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Existing baseline regression/CI and operator upgrade | Passed on the exact heads recorded below                                                                                                                                                                            | Combined local checks passed; exact-head CI remains                                                    |
| Unsaved sequence navigation                          | Real internal-link Stay/Escape/Discard and native-link confirmation passed; three same-document Back/Forward cycles retained subject, refused body, blank day and step order; Discard then Back restored saved copy | Exact-head authenticated CI                                                                            |
| Suppression changing during effect-admission wait    | Real protected-command lock schedule produces zero fake physical adds with fix, one with historical baseline; debit retained and terminal replay passed                                                             | Exact-head CI; separate database-to-HTTP gap still requires existing in-flight stop handling           |
| Real-driver release counters                         | Four bigint projections use canonical text and bounded parsing; actual PostgreSQL and Prisma payloads agree                                                                                                         | Exact-head CI                                                                                          |
| Existing actual delivery/threading                   | Two-message Gmail thread verified; earlier separate message in Spam                                                                                                                                                 | No reliable inbox-placement claim                                                                      |
| Ordinary-day unfinished follow-up                    | First receipt verified; reviewed remaining-plan controller waits until September17                                                                                                                                  | Remaining revised follow-up, final Gmail check and pause                                               |
| Full provider release capability worksheet           | Unproven                                                                                                                                                                                                            | Real counter/load/calendar/expiry/stale-fence/seven-day evidence remains; fake tests do not substitute |

#### Reproducible local evidence and limits

`test-results/sending-admission-suppression-proof-results.json` in the fix
worktree has SHA256
`f37a06f35eded53e60bd10dc36edd7c0d585ad5f72f6f64c8147f0ba206a3585`.
It records exact source hashes, disposable clone identities, retained failure
attempts, and both fixed/baseline runs. Actual PostgreSQL/Prisma read equality
was checked separately; it is not a result embedded in that JSON artifact. Suppression commits after admission releases its locks but before the
wrapped admission response returns to the application; it does not commit
while those locks remain held. The fixed path performs zero fake physical
adds, preserves the already-incurred debit, settles `not_dispatched`, and
replays without a provider call. The historical path performs one fake add.
No real provider transport, operator database, canary journal, template,
shared credential or grant changed.

`test-results/sending-navigation-browser-proof.md` and
`test-results/sending-history-navigation-browser-proof.md` record actual
SequenceEditor/Next Link browser checks in isolated synthetic harnesses on
ports3411/3412. They have inert actions and no auth, database or provider path;
authenticated CI remains separate. Repeated history checks proved hydration
and the same workspace instance across all three cycles. An earlier apparent
Discard failure was missing harness CSS, and an earlier apparent history loss
was a pre-hydration full-document navigation. Neither is a product defect.

Drafts are bounded in memory to ten campaigns and 500,000 serialized characters
per campaign. Exceeding
that capacity shows a warning; no stale retained draft is silently restored.
They do not survive full document reloads, which retain native unload warning.
No universal browser-history leave dialog is claimed.

#### Continuity and frozen runtime

Interactive engineering resumed at06:30 UTC September16 after the user
correctly challenged that only the timed controller had kept running. Do not
describe that earlier waiting period as continuous interactive QA. At07:53 UTC,
Node PID93141 and caffeinate child93150 were independently verified alive with
their original start identities. The first send window remains13:00 UTC.
Neither source tree pinned by the active controller has changed HEAD. The local
operator and active sending experiment remain unchanged. The two synthetic
Next harness servers on3411/3412 were stopped through their owned tool sessions
after browser proof completion; the operator and live controller were not stopped.

### Scoped recipient check is prepared

At08:31 UTC September16, the browser agent confirmed the approved recipient's
Gmail session and an exact sender/recipient/subject search with `in:anywhere`.
It showed no matches, as expected before the first window. Private readiness
record: fix worktree `test-results/sending-ordinary-day-first-gmail-readiness-private.json`
(mode0600, frozen helper hash pinned). This is not delivery evidence. The agent
is idle after preparation; root must resume it when the existing controller
records `first_message_confirmed`. Do not imply a separate Gmail polling
process is running. No new provider read, message or unrelated mail access
occurred. Root still owns the timed wait and verification continuation. A separate
read-only local evidence watcher is now running in tool session64451 from the
fix worktree's ignored `test-results/sending-first-message-evidence-watch.py`.
It checks the frozen source hashes, reads only the existing private owner log,
prints redacted stage fields, and exits on first confirmation, recorded refusal
or14:05 UTC cutoff. It has no provider/database/browser path. Root must resume
the prepared Gmail agent when it reports `first_message_confirmed`; neither
this watcher nor the idle Gmail agent is a second sending controller.

### Approved ordinary-day controller is running

The user approved the exact two-email September16–17 experiment, then explicitly
asked for autonomous continuation. At01:29 UTC September16, the bounded local
controller is running in tool session80304, Node PID93141, with `caffeinate -i`
child PID93150. Independent read-only process checks verified both alive with
the same01:28:44 UTC start; the Node parent is Codex PID8944.
Its initial complete observation passed: one authorized recipient, zero sends,
exact draft campaign and strict safe switches. It is waiting for13:00 UTC
September16 (09:00 Toronto). First-send cutoff14:00 UTC; after the actual first
send it waits24hours plus15minutes, then checks unfinished/no-renewal state,
pauses, edits only the unsent follow-up, renews September17, resumes, verifies
the revised same-thread completion and pauses. Final cutoff20:30 UTC September17.
Do not start a second owner, retry effects, change source pins or reset this DB.

Active files, ignored and private:

- `test-results/sending-ordinary-day-owner-v2.mts`, SHA
  `68c2e3bdc0631c559e1b1c3875eafd78ee0ddb959915bb15c37d5962a61fe357`.
- `test-results/sending-ordinary-day-canary-v2.mts`, SHA
  `bc61b90ba36e0203fc93bf5e5cdd4b66fe14524612a00e1e3436d2ee032b9608`.
- Controller log: `test-results/sending-ordinary-day-owner-v2-private.jsonl`.
- Packet: `/private/tmp/provena-ordinary-canary-6a8b0877-5381-473a-aa50-96fde110be07`.
- Exact provider campaign: `b407a73a-88c5-4984-ae9c-9ee6ebd33ace`.

Only the approved sender/recipient pair is permitted, with two total emails and
one per campaign day. General release stays disabled. The controller caps65
observations and400 requests plus3 cleanup requests; no mutation retry. The
machine must remain powered/networked. Idle sleep is inhibited while the owner
runs. Verify the PID/start identity and log before assuming it remains alive.
The next agent should inspect that log, use the retained tool session if still
available, and review new private evidence. Do not launch another process merely
because there is no new log while it waits for real time.

#### Preparation corrections and retained evidence

The first frozen run failed before dispatch because its postgres login lacked
effect-function EXECUTE. Complete provider inventory confirmed campaign absent
and the isolated journal had0 records. No grants were changed. A fresh successor
uses the existing `provena_worker_login` for claim/mark/complete only; root proved
that contract in an explicitly rolled-back transaction. Its26 pure tests passed.
Original failed artifacts remain unchanged and must never be retried.

The successor created the exact draft, but Instantly omitted two safe-switch
fields. Omission remained unknown. A separately reviewed one-time configuration
repair on that same empty draft set them explicitly and required strict readback;
no second create, lead or activation occurred during repair. Both flags now
read false, every other field stayed equal except timestamp_updated, and the
original create was reconciled with truthful durable provenance. The separate
repair adds one setup PATCH: total possible experiment mutations9 rather than8,
with the same two-email ceiling. Production already implements this strict
fresh-create correction; no product code change was needed. The later approved
recipient add passed; isolated creation, repair and add records are all completed.

Repair source SHA `3469e89664271a19271065f3c7a77df3ed1a8244ade27d605ef62a070dd4bcdf`;
after-proof SHA `436abf7ad89545f30beed76b7b5013cf47b938919a39bb98768364494a54e154`.
Record a coordination race: root launched the reviewed repair while an author's
final edit added frozen-input rechecks and raw observation retention. The added
branch executed and final code received independent post-run review. The delta
only tightened evidence checks; one PATCH/11 requests and all exact private
evidence links were verified. Do not describe final-source review as preceding
execution. Both author and reviewer are now finished; frozen artifacts stand.

QA is not complete: this bounded provider experiment does not prove all-step
capacity vectors, daily reset/DST/weekends, same-day counter preservation,
general unattended expiry, stale fencing, seven-zero-day restart, or the full
production-worker release path. Final Gmail receipt checks are also pending for
the new ordinary-day messages.

### Approved operator update and post-update acceptance passed

The user explicitly approved the quoted backup-first operator update with
"sounds good". The previous automatic-review approval blocker is resolved.
Root rechecked all four final helper hashes and reran read-only `inspect`, which
passed, then executed the unchanged reviewed fresh updater. Apply session93814
completed exit0: exact runtime `b2784d60`, schema20260915090000, both apps ready,
release=false, backup retained and managed platform services unchanged.

Fresh backup: `/private/tmp/provena-local-backup-b2784d60`.
Independent filesystem review verified all16 manifest artifacts, both isolated
restores, exactly8 omitted grants per restore,43 CHECKs with0 mismatches,
1 recovered Storage file, and the nine-migration rehearsal preserving all223
old tables' rows/counts, roles, sequences and required protections. Private
files/directories remain0600/0700. Evidence hashes:

- Manifest: `cc0d64081577e9c563ed9308d2b8a72f45a74c0afb6df1ccc99f6a531ff79bb4`.
- Restore proof: `efddae3933280867b989721116103dc092452987c8a8b40a52b23a428b155120`.
- Rehearsal: `a2014ae4fa0a19d2b128a88b9067d178e3d6f29a2dc03eb6cfcfa0cd8f4b2731`.

Actual authenticated port3000 acceptance passed after update: corrected header,
6 Members with1/2/3 state counts after Refresh and reload, version4, all4 history
versions, keyboard History access, launched restore refusal,3 sender From/closing
updates and disabled release controls. Widths320/390/768/1440 had no document
overflow; desktop and narrow mobile screenshots were visually inspected.
Viewport override reset; original tab retained. No product mutation submitted.
Proof: ignored `test-results/sending-post-upgrade-browser-proof.json`.

Independent read-only runtime verification passed after a verifier-only correction:
Next16.3.3 overwrites the child's process title, so macOS `ps` cannot expose its
environment. Complete launcher configuration equality remains required; the
listener must have the exact expected title, parent, start continuity and CWD.
Partial/mismatching environment evidence still fails. Authenticated readiness
checks validate actual runtime flags separately. The report explicitly labels
child environment readback unavailable rather than asserting equality.
20 synthetic cases pass; root reviewed and executed the corrected verifier
SHA `4eb84b8112166efdccc4d41cd47602a8f4e1fab4217e16efeda8e05964524905`.
Session26350 exited0: both canonical ledgers90000, launcher configuration, runtime
identities, both authenticated readiness responses, release=false and archived
backup/rehearsal integrity all passed. No current worker-row equality is claimed.
Proof: ignored `test-results/sending-post-upgrade-runtime-proof.json`.

A post-restart bounded provider read confirmed the exact authorized canary remains
paused/completed:2 sends,1 lead,0 replies,0 bounces, last send September14; no
September15 daily row and today's diagnostic unavailable. The exact sender's
warm-up remains off/score0. No provider mutation or new email was issued.

Do not rerun the updater: it has committed and restarted successfully. All old
process pins and old-schema preflight commands are historical. Seven genuine
provider proofs and warmed sender readiness remain unproven; general release
stays disabled. Neither PR is merged and no hosted deployment occurred.

### Remaining live proof scope

The reviewed ordinary-day controller above now owns the bounded September16–17
experiment. The following pre-controller assessment explains the remaining
limits; it is not an instruction to prepare or launch another runner.

Before that controller was prepared, independent contract audit found no ready mutation runner for the next ordinary-day
experiment. Both historical canaries pin September14 and existing completed/replied
effects; even their observation modes claim a database effect. Never reuse them
unchanged or substitute the broader historical spike runner.

A fresh isolated experiment using only the authorized pair could prove useful
unfinished-reopen/overnight observations: one enrollment, at most2 physical emails,
ordinary day0/day1 timing, cap1, fresh immutable effects, complete campaign inventory
and date-bounded windows. It must be prepared and reviewed before execution and
cannot certify the complete production worker path or all seven capabilities.

Full worksheet acceptance still requires actual elapsed weekends/both DST transitions
and seven complete zero-send days. The30/12 and10/6 counter vectors and30 unfinished
follow-ups cannot be witnessed by one normal2–3-step enrollment. Do not silently
expand recipient scope or enable automated warm-up, which contacts other recipients.
The exact sender is currently warm-up off/score0. These are evidence/scope limitations,
not defects that passing another synthetic test can resolve.

A September16 contract audit traced these requirements to owner-accepted
architecture §3.2 and SND-20 acceptance. Exact30/12,10/6,30-unfinished and
both-DST witnesses are the documented SND-01/03 proof procedure, not individual
machine-checked fields or a fixed release date. The current authority CLI
attests all seven capability names together and binds reviewed evidence to the
account/credential; it cannot promote this partial canary as a capability pass.
The controller correctly records `capabilityApproval: false`. A different or
reduced proof procedure needs an explicit product-contract decision, not a QA
assumption. No extra calendar wait beyond the documented proof was invented.

### Prior approval blocker and pre-update preparation (resolved; historical)

PR473 current head `cc0151571` now passed BOTH exact workflows, including all224
browser cases (200 production,1 development,12 Publish,11 Sending), with no
failed/flaky summary. Application35026667421 completed successfully. Private
log: `/private/tmp/provena-cc015157-application-ci.log`. The combined UI runtime's
Database35027399894 passed145 suites/5,962 assertions and its workflow smoke;
private log: `/private/tmp/provena-b2784d60-database-ci.log`. Combined
Application35027399853 also passed all224 browser cases (200 production,1
development,12 Publish,11 Sending), with no failed/flaky summary. Its private log
is `/private/tmp/provena-b2784d60-application-ci.log`.

While browser CI ran, root started the latest UI on temporary port3350 using
the existing local web configuration and release=false. Actual persisted UI
acceptance passed: the zero-eligible header is truthful, all6 members retain
their1/2/3 state counts, v4 survives reload, all4 history versions load,
keyboard Tab reaches History, launched restore offers no confirm action, and
the sender picker changes all3 From lines/composed closings. Viewports320/390/
768/1440 have no document overflow; desktop and both narrow mobile views were
visually inspected. Existing manually typed Sarah closings were not edited.
Viewport overrides were reset, the preview tab closed, and exact preview
PIDs36955/36969 proved absent with3350 closed. Original listeners94491/94492
remain running, and the UI tree is clean. Proof: ignored
`test-results/sending-ui-preview-proof.json`. This is a latest-web/old-schema
preview, not upgraded-backend acceptance. A read-only query of migration80000's
exact repair-loop candidate predicate returned0 before the fresh backup attempt.

The isolated repair is complete. A new read-only PostgreSQL preflight also passed:
44 authority records,1,151 existing ACL records,4,849 additional permission records
and10,437 context records match the repaired target, with stable source metadata.
Evidence: ignored `test-results/sending-supplemental-preflight-WnvFTD/summary.json`.
The fresh raw-to-normalized ACL linkage query separately passed for1,151 objects
on each side; `test-results/sending-fresh-acl-link-readonly-proof.json` records it.
Neither check wrote database data or permissions. Pending/processing jobs and
outbox rows were both0 in a fresh operator read.

Root and independent review completed the fresh helper/executor wiring. Final
review pins are now set, while exact CI, process identity, backup equality,
rehearsal and proof-age gates remain mandatory:

- Fresh inspector `sending-local-update-fresh.mts` SHA
  `b54dc6a59136334d372c684e64cfe2e209710725a7042ae7c5e90153e63dc84e`.
- Fresh backup `sending-local-full-backup-fresh.cjs` SHA
  `3db8f5e6c5e24399431109f8f858131e85a120922ae7dc8ec2309fe00d9c8cc7`.
- Fresh executor `sending-local-post-proof-upgrade-fresh.mts` SHA
  `e4057ca4c16f6d23c97d1dbd6883276fa34a20c962fb41a21754b01a4fc7ca78`.
- Shared metadata SHA
  `aeb6b696a4349af8409b180efc42f163ac1d0ef5cedb8d9067ec6e6bd704f777`.
- Exact nine-migration transaction SHA
  `24be273f65edcb57b4533cbecc3dee486837156b87bb5198548c9aa1cf3066d3`.

The metadata/guard suites passed121 synthetic tests; fresh executor suites passed63
(including9 owned-process cleanup cases). Historical helpers remain unchanged.
Root observed the same four process starts at `Tue Sep 15 14:46:45 2026`; the fresh
inspector enforces them and passed read-only. The final executor `plan` passed.
Its initial `inspect` correctly stopped at `exact_ci`. After both combined-head
workflows passed, the final read-only `inspect` passed: runtime `b2784d60`, database
head20260914060000, valid configuration, release=false, writes=false and
restart=false.

**Automatic approval review rejected the subsequent apply invocation before it
executed.** Its stated reason: stopping the running operator apps and applying
nine forward migrations is a consequential operator-state change outside the
user's "Approve isolated restore repair" authorization. No process was created;
no fresh capture, app stop, migration or restart ran. Root requested separate,
explicit approval for this prepared backup-first operator update. Do not bypass
this rejection with direct SQL, split operations or another executor.

Next: obtain that explicit approval, then recheck exact process identities, source
state and CI before the reviewed executor
`apply --confirm-backup-first-upgrade-b2784d60` with pinned Node24/PATH. It takes a
new complete backup and verifies two separate isolated restores, storage recovery
and unchanged old rows before any operator migration. It starts the UI worktree
runtime, retaining the QA worktree as baseline recovery before commit. Do not
rerun a historical updater. After successful update, perform actual persisted
UI/reload/mobile/keyboard acceptance; ordinary provider release remains closed
pending the separately listed seven capabilities and warm-up evidence.

### September 15 continuation audit

The successor session rechecked GitHub and the actual worktrees. PR473 is now
at `cc0151571fdb6e51f92342d99ae4d1e944f5e37c`; Database35026667385 passed
and Application35026667421 passed. The preceding `ebfde61a` had both workflows
successful. PR477's `ae3995db` passed both Database35021161279 and
Application35021161195, including224 browser cases (200/1/12/11). Its plain
Save/Resume synchronizer correction is verified. Root then merged the updated
QA parent into that separate branch: combined head
`b2784d60ec5f4024c537c6e968ad991373f5f1ef` passed complete local `pnpm check`
with11,229 tests and both builds and is pushed. Database35027399894 passed;
Application35027399853 passed all224 browser cases. Neither PR is merged into main. The older
PR477 status below is historical. Root also inspected the two synthetic
desktop/mobile header screenshots from artifact10416284281; text and wrapping
are correct. The later successful run has no artifact under failure-only upload.

Independent code review reproduced three lead-readback defects: case-sensitive
provider email matching, last-row-wins adoption of conflicting identities, and
permanent adoption from an incomplete page prefix. The pushed commit contains
corrections in `ordered-leads-add.ts` and application/integration
regressions. Complete listing is required before adoption, exact repeated
identities deduplicate, conflicting identities remain pending, and recovery does
not add again. Seven new application cases plus one adapter case and a
strengthened existing truncation assertion pass. Pinned Node24.19 application
tests:2,077; integrations:1,107; both package typechecks and scoped lint pass.
Root's complete `pnpm check` passed11,226 tests (1,538 scripts and9,688
package/app tests), lint, types, deterministic Prisma generation and both
provider-free builds. Independent final review found no remaining patch defects.
Both exact-head CI workflows subsequently passed as recorded above.
README, AGENTS and the integration contract describe the change. A fresh
read-only operator query confirmed both ledgers remain20260914060000.
The reviewed read-only local inspector also passed current process/configuration
identity checks: listeners94491/94492 and parents94478/94479 still match. Web
readiness is200; workflows is503 specifically for schema_incompatible, with
the provider key present. Both release gates remain false. These are observations,
not reusable permission to signal a PID without checking its start identity again.

Fresh browser checks on the unchanged operator runtime confirmed the known
zero-eligible Ready wording, six stored Members, disabled campaign controls,
history opening, launched restore refusal, keyboard access to history, and
sender selection changing the preview From/composed closing. Viewports320,390,
768 and1440 had no document-level horizontal overflow;320 and390 were visually
inspected. Temporary viewport overrides were reset. This is a baseline, not
post-migration acceptance, and no stored campaign content was changed.

The bounded live read-only canary check was rerun with Node's
`--conditions=react-server --import tsx`: the exact authorized two-step canary
remains paused/completed with2 sends,1 lead,0 replies and0 bounces. Schedule,
timezone and campaign limit remain unchanged. The provider's today diagnostic
is still stale; the exact sender has warm-up off/score0. No send, provider write,
purchase, database mutation or capability promotion occurred.

Independent restore review confirms the eight lost schema grants and identifies
one additional failure-cleanup gap: a replacement child can survive after its
launcher exits or listener closes. An additive, non-executable review proposal
is retained in ignored `test-results/sending-restore-repair-proposal.md`, with
exact isolated-target predicates, strict equality and cleanup requirements.
Seventeen synthetic helper tests pass; these do not prove PostgreSQL restoration.
The user explicitly answered "Approve isolated restore repair". New standalone
`test-results/sending-isolated-restore-repair.cjs` and its pure core pass70
synthetic tests and independent review. Root's initial read-only inspect passed
archived data and existing ACL comparisons, then refused at context_equivalence.
Read-only diagnosis found16 dropped-column tombstones in the source that a
logical dump omits. Comparing surviving columns in their original relative order,
with every other column field retained, gives exactly10,437 matching context
objects. Fifteen added negative tests reject real column/order changes; the raw
diagnostic evidence is retained. The corrected read-only inspect passed. Full
verification then refused specifically at schema_authority_equality, preserving
the strict missing-eight-grants gate. A reviewed rollback-only grant test forced
the final postcondition to fail after both GRANT statements; PostgreSQL returned
the exact expected error and a fresh session proved all permissions unchanged,
with all eight grants still missing. Evidence is in ignored
`test-results/sending-grant-rollback-proof-DfOvX4/proof.json`. The approved repair
completed successfully at2026-09-15T21:58:22Z: exactly eight grants restored,
all223 archived table counts and sorted row hashes equal, all unrelated raw
fingerprint fields unchanged, inventoried authority equal, and43 CHECK definitions reparsed with zero
mismatches. No operator writes, provider calls or app process changes occurred.
Proof: `test-results/sending-isolated-restore-evidence-idA4pV/proof.json`.
An independent verify-only rerun passed at2026-09-15T21:59:50Z, restoring zero
grants and confirming the same full equality. Its proof is
`test-results/sending-isolated-restore-evidence-QjeT2w/proof.json`. Wrapper SHA:
`b7714102e9ac352999a56d738780584866b0f31d220a87ae43ecd6c58ab6b273`.
Independent review confirmed the proof and rollback artifacts. The old full-backup
helper remains unchanged. Supplemental context is diagnostic current-source
evidence, not retroactively captured archive metadata; fresh capture is still
required before any cutover. Exact target is the retained ebfde61a restore,
immutable container IDa409bf0ddc9b8d814a19adcd30aca5e4de17fee7d0d9b5ebbc2543e6fe53a29e.

The ignored post-proof executor now captures replacement launcher/listener
PID/start identities, proves their exit, refuses unknown/reused processes or
failed OS probes, and retires tracking only after proven cleanup. Eight tests
passed, including seven actual synthetic-process scenarios; all their processes
were removed. No operator processes were touched. The reviewed cleanup version SHA was
`1a4edb1e331905df7a2fb308300d36d3a35901ca3f39783aa0411ac40d330d47` and it still
pins `PENDING_ROOT_REVIEW`. Source/CI/process pins remain stale and must not be
used for apply. No operator cutover has run.

The executor now additionally checks every captured table in migration rehearsal,
preserves all original fields, and permits only the exact new nullable JSONB
`pinned_source_json` field on `provider_campaign_control_requests`, with no
default and no nonnull historical values. It checks exactly nine additions to
each ledger, three empty new plan tables, old roles/sequences/authority/table
protections and new table ownership/RLS/backup SELECT policies. All rehearsal SQL
uses the immutable target ID and topology is rechecked immediately before
migration. Root reran39 preservation/isolation tests successfully. This prepared
executor SHA is `dc7a43371c10fba93d7aa89c34246a340d155c29cf47bad9c8368ec437fa6b96`;
independent review found no blocking defect. Operational modes have not run and
stale apply pins remain unavailable. If migration80000 legitimately repairs an
eligible authorization row, strict preservation will stop for exact delta review.

The separate fresh-backup preparation is complete, but not operationally reviewed
or executed. Ignored `test-results/sending-local-full-backup-fresh.cjs` SHA:
`db002e4dad7eeb291fd4f095d3728aaa7041dd48022f1845f84a0bad40aa8e4d`;
`sending-fresh-restore-metadata.cjs` SHA:
`28fb81cf20b8e52c510b405ffd785ca18f3b953e5d26eac309b60cc626e5af29`.
Agent reports104 synthetic tests and both syntax checks passed. Root reviewed the
shared comparator and requested exact supplemental keys/context-array validation;
that correction is included. The new wrapper still needs full root review.
It targets combined runtime head `b2784d60`, with distinct QA tooling and UI runtime
roots, and leaves `reviewApproved=false`, tooling/process pins null and inspector
hash unavailable. Its supplemental metadata is designed to be captured before/after
the dump, including additive view/function/column/type ACL inventories, rather than
inferred from today's source. Storage restoration and immutable target fencing are
required; only restore can reconstruct the exact eight grants and revalidation
cannot grant. No fresh capture, container creation, SQL rehearsal or cutover ran.
Expanded ACL queries still need real database validation; any newly exposed
difference must refuse. Executor wiring must align the new names, runtime root,
supplemental proof fields and digest-based target image identity before execution.
Existing evidence and restore targets remain retained.

General release still lacks all seven provider proofs, warmed sender readiness,
and post-upgrade local acceptance. Triage classification/manual reply and safe
Reassign continuation remain separate unavailable capabilities. Software QA
must not be reported as ordinary recruiting-release approval.

Previous pushed QA/handoff checkpoint (superseded by the continuation above):
`ebfde61aef93a760a76d4b081b77fd4c86dceb8d` on PR473. Fresh
[Application34964933840](https://github.com/provena-eng/provena-os/actions/runs/34964933840)
and [Database34964933845](https://github.com/provena-eng/provena-os/actions/runs/34964933845)
both fully passed, rechecked after the user approved archival repair. The previous
exact-a5133de4 runtime CI also fully passed. This newest commit changes only a disposable fixture-cleanup
script and this handoff. Later uncommitted handoff bookkeeping is intentional;
preserve it instead of resetting the worktree.

**Exact five-record archival repair completed successfully.** The
read-only audit checked all676 validated application FKs. Two fail for the same
five `contact_safety_checks` rows: both their people and candidacies are missing.
The other674 passed. All five are `publish` / `allowed`, share timestamp
`2026-09-14T02:33:48.568064Z` and one Role/Company/correlation, and retain one
Member publication plus five system enrichment-completion audits. Role and
Company still exist. These are **not established disposable fixtures**.

The user explicitly answered **“Approve exact five-record archival repair”**:
preserve full contents in a verified private recovery artifact, then remove only
those exact five orphans. Root reviewed the private helper and verified the full
contents against the retained backup, created/fsynced the private archive, ran a
rollback-only QA deletion proof, then executed the exact operator deletion in
session45210 (exit0). All other table contents and all constraints remained
unchanged. A fresh audit now passes **all676 validated application FKs** with no
failures. No parents were fabricated and no safeguards disabled. The recovery
archive is `/private/tmp/provena-five-contact-safety-archive-ebfde61a`, with full
records, SHA256, guarded recovery SQL and both QA/operator proof files. Recovery
to product tables requires recovering the original missing parents first.
Private helper: `test-results/sending-five-record-archival-repair.cjs`, SHA
`985870b68297ff2bc1e74f1232f588ce9fc6f3a7bca7f51d6fc225f7c910f9a7`.
Both earlier full backup sets are retained. No September15 operator migration
or merge has occurred yet.

- All Sending source CI on `a5133de4` passed:224 browser cases, the full Database
  workflow,11,218 local script/package tests and both builds. Detailed run links
  and historical evidence follow below.
- All three local update attempts stopped before migration and automatically restored
  baseline apps. Latest verified listeners: web94491(parent94478),
  workflows94492(parent94479). Both database ledgers remain14060000 and live
  release remains disabled. Old updater/inspector process pins are stale.
- **Post-repair session71958 finished with restore-readback failure, before migration.**
  Full standard archive restore and restored constraint validation succeeded;
  comparison against the captured fingerprint failed. No migration ran;
  baselineRecovery=ready. Read-only diagnostics found all223 full table fingerprints,
  sequence states, Auth bindings, roles and database settings identical. Remaining
  differences are raw ACL ordering/default representation and43 CHECK definitions'
  Boolean parenthesization. A rollback-only PostgreSQL proof now confirms all43
  CHECK definitions reparse identically, and1151 table/function ACL objects have
  identical effective grants. Evidence: ignored
  `test-results/sending-restore-pg-equivalence.json`. All seven negative probes also
  refuse genuine differences (CHECK operator/literal/cast and ACL privilege/grant
  option/grantor/grantee). **Supplementary authority checking found a real gap:**
  two schemas, `graphql` and `graphql_public`, each lack four source grants after
  restore: USAGE for anon/authenticated/service_role and grantable USAGE for postgres,
  all granted by supabase_admin. This is actual privilege loss, not redundant
  provenance; only the owner's own CREATE/USAGE remains. Do not waive equality or
  label this fully verified. The other42 supplemental objects match. Details remain in private
  `test-results/sending-authority-difference-private.json`; read-only diagnosis of
  faithful grant restoration is complete. Source `pg_init_privs` retains both
  schemas' exact ACLs as extension-initial privileges although neither schema has
  an installed extension dependency. The real dump has their CREATE SCHEMA entries
  but no schema ACL entries. The isolated restore therefore cannot reconstruct
  those baseline grants from the dump alone. Ordinary owner-issued GRANT can
  reconstruct exactly the eight missing tuples; no catalog edits or role memberships
  are required. Neither agent performed a grant. An attempted
  main-helper normalization/additional-authority patch was rejected by automatic
  review as potentially weakening verification; it did not apply. Do not bypass
  that rejection. A nonblocking approval question now asks for narrowly scoped
  verifier normalization/additional checks and exact eight-grant restoration only
  in disposable restore targets. No response has been received yet; no running
  database permission/constraint changes are proposed. Negative evidence:
  `test-results/sending-pg-metadata-negative-proof.json` (all seven probes refused).
  No fourth attempt has started; all evidence is retained.
  Root verified both ledgers still14060000, six safety records remaining, and
  baseline listeners web94491/workflows94492. No migration-rehearsal target was
  reached. The archival repair remains successful; do not repeat its deletion.
  The current ebfde61a `inspect` passed; root reviewed the refreshed helper pins
  and orphan-zero refusal. This session is complete. Do
  not assume current process IDs or database revision while it is active.
  Fresh private artifact targets end in `ebfde61a` (no retry suffix). This checkpoint adds a verified disposable-test cleanup correction and
  this updated handoff; it does not change Sending runtime code. Query the actual
  Git/PR head and require its fresh CI, rather than treating a5133de4's results
  as results for a later commit.
- Finish metadata equivalence verification on the existing isolated restore target
  while apps stay online, resolve the two-schema grant preservation gap without
  weakening equality, then prove restoration, rehearse migrations and retry the local
  update with freshly reviewed process/head/config pins. Never rerun an old
  helper blindly or reset the operator database.
- Independent executor review found four local-update verification gaps: missing
  schema/default/sequence privilege inventory; listener closure alone did not prove
  app process exit; slow CI could age a proof before migration; rehearsal lacked
  full old-row and global-role preservation assertions. Private inspector/executor
  changes now require both exact app processes to exit, verify fresh proof after
  slow gates, and check full old-row hashes/global roles in rehearsal. Root reviewed
  these changes; no operational mode ran. New targets are prepared as
  `ebfde61a-retry2`, but the full-backup helper is still unchanged and the executor
  intentionally pins `PENDING_ROOT_REVIEW`, so apply is unavailable. Inspector SHA
  `3ce0cf636f729805ee1c34615ed9835cdb5377ebb8de9ba644d3e3d2391d4d2f`;
  executor SHA `cfad4f42d3aecb64a85982c3aef1f18805a4548c16607d8af33c69e23d0c62af`.
  Transaction SHA remains `bbd329549c57d745686af008bc9968d6afb2b15c8e55e033931593c28bca6699`.
- Final local UI/reload acceptance and the seven ordinary provider-release
  capabilities remain outstanding. Warm-up and reliable inbox placement are
  not proven. The software test pass is not a general sending-release sign-off.

A new read-only Chrome baseline confirmed six Members (one LinkedIn-only, two
blocked, three queued with no mailbox able to send). It also exposed a summary
wording defect: persisted launched state can render “Ready” with zero warm-up
eligible mailboxes. The count is scoped to the setup domain, whereas Sending
progress unions provider-campaign and setup inboxes; do not change it to total
mailboxes or infer lost data. UI agent is implementing a narrow catalogue and
regression fix in separate worktree `/private/tmp/provena-sending-ui-readiness`,
branch `fix/sending-zero-readiness` based on ebfde61a. The fix is now implemented:
one catalogue string explicitly labels warm-up-eligible mailboxes and policy
capacity; two unit-test files cover zero eligibility, the eligible subset and preserved
launched/paused lifecycle. The fourth file adds exact summary and desktop/mobile
visual assertions to an existing synthetic browser case. Root reviewed all four
files. Full final `pnpm check` passed11,221 tests (1,538 scripts plus9,683 package/app)
and both builds; narrow regressions140 pass,24 browser cases discover. Browser
execution is deferred to CI because local fixture ports are operator-owned.
The clean separate branch is pushed at `b1adacd30adea66d2edd4693f7b18954e95a31fc`,
[PR477](https://github.com/provena-eng/provena-os/pull/477), based on PR473.
Application35014147102 and Database35014146766 are in progress, not yet green.
No merge. Active QA source stays unchanged while the backup proof is diagnosed.
Do not lose that separate work.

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

**Verified Sending runtime checkpoint: `a5133de4b8c8daf8292018d49579653c29f6d262`.**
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
Private read-only audit helper:
`test-results/sending-local-fk-audit.cjs`. The676-FK aggregate was recorded in the
conversation/tool transcript, not a separate log file; no later audit is implied.
Each backup directory retains mode0600 `database.dump`, `globals.sql`,
`source-fingerprint.json`, `manifest.json` and `subprocess-private.log` inside a
mode0700 directory. Never print or commit their contents. Exact retained targets:

- `provena-local-restore-proof-a5133de4`:
  `4b7e0de7cbd89cbe68f8cc9993619221d6bb40eb2b43e4b62d0d63b3c666dba4`.
- `provena-local-restore-proof-a5133de4-retry2`:
  `118a204c74f55e6cb2cd588d335e61be3c1dcd4a903f6b712ca367ab9c6c5d25`.

Both were last inspected running with network mode `none`; neither is a verified
restore. No migration-rehearsal target was reached or created in either attempt.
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
  `supabase_db_provena-os-4d590f91f50088ef0e269e16032f1`, now schema90000 after
  the explicitly approved backup-first update. Never reset. Web3000/workflows3001
  run combined UI worktree `b2784d60`; Inngest remains8288. Both apps passed
  authenticated readiness and release=false. Credentials stay private.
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

## Earlier post-upgrade resume checklist

The current top section supersedes branch/check status in this earlier checklist.
Do not overlook PR480 or the already-running ordinary-day controller.

1. Read the current status at the top and repository/nested instructions. Preserve
   the original operator checkout and QA worktree's uncommitted handoff. QA source
   is `cc0151571`; running combined UI/workflows is `b2784d60`, schema90000.
2. Both exact-head workflows passed for both PRs. Approved backup-first operator
   update, independent runtime verification and actual persisted UI acceptance
   are complete. Do not rerun the updater or use old process pins. All private
   backup captures and both new disposable proof databases are retained.
3. The next scope is genuine provider conformance evidence. Keep ordinary release
   disabled; do not promote missing evidence based on mocks, fake clocks or
   accelerated canaries. Only the explicitly authorized sender and recipient are
   available for bounded live QA; unrelated queued recipients are out of scope.
4. Assess the seven capability procedures, elapsed-calendar requirements, warmed
   sender readiness and missing Triage/complaint-source prerequisites before any
   release decision. Preserve the exact existing canaries paused unless an
   explicitly bounded reviewed next experiment calls for changing them.
5. Record actual results and cleanup here. Do not merge either PR or mark QA
   complete based solely on local/CI tests, the update or the restore proof.

## Earlier operator migration preparation (historical, superseded)

Three full private backup captures exist. The third restored all data and
constraints, but final metadata equivalence verification is not yet integrated
into the approved updater. The exact failure history and now-passing676-FK audit
are above. Do not mistake a generated plan or partial verification for complete
restore approval. The operator schema remains14060000; the separately approved
five-row archival repair is complete. Fresh read-only preflight session43445
passed identity/configuration checks: web readiness is200; workflows reports503/schema_incompatible
because current worker code requires70000. That failure response omits schema
fields. APP_VERSION is not a readiness field; verify process configuration.

The ignored helpers in `test-results/` are reference material, not ready-to-run
commands: `sending-local-update.mts`, `sending-local-upgrade-preflight.mts`,
`sending-local-full-backup.cjs`, and `sending-local-post-proof-upgrade.mts`.
Their current review status and exact pins are maintained at the top of this
guide. The executor currently has a deliberately nonmatching backup-helper pin.
The still older `local-server-cutover.mts` has no backup and nonfatal readiness
checks; never use it unchanged. The current nine-migration transaction SHA is
`bbd329549c57d745686af008bc9968d6afb2b15c8e55e033931593c28bca6699`.

After resolving verifier approval and fresh exact-head CI/review:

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
its bytes are included privately in all three captures. Vault has0 rows; future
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

## Earlier September 16 preparation: Gmail verification and approval history

The user explicitly approved restricted Gmail inspection. The authorized
recipient's Gmail UI confirms the September14 two-step test in one Inbox
conversation, correct sender/recipient, first and inherited `Re:` subjects,
both bodies and composed closings, signed-by domain and TLS. The earlier
delivery/reply test is labelled Spam. No reply was sent. Private aggregate
evidence: `test-results/sending-gmail-receipt-proof.json`.

A separate two-message ordinary-day experiment is fully prepared in source,
independently reviewed and tested (25 tests passed). Its intended first window
is September16 13:00–14:00 UTC; the controller waits an actual24hours plus15minutes
after the first observed message before checking no-renewal silence, pausing,
editing only the unsent step, renewing September17 and resuming. Forward
operations stop at September17 20:30 UTC; exact-campaign cleanup stays available.
This narrower experiment cannot certify all seven release capabilities.

**Historical, resolved above:** automatic approval review rejected enabling its execution gate,
requiring explicit approval of that gate and final hash. No canary packet,
campaign, lead, effect, new email or controller process was created. Both gates
remained false at that point. The exact reviewable proposal, current/proposed hashes, recipient
and request ceilings are in the ignored local file
`test-results/sending-ordinary-day-execution-proposal.md`. The user subsequently
approved it. Do not change frozen dates silently after their cutoff.

The previously approved operator upgrade remains complete and sending release
remains disabled. QA is not complete. These local helper files and private
evidence must not be committed.
