# Sending implementation plan

| Field                    | Value                                                                                                                                               |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Status                   | `Active` — SND-01–19 are composed; SND-20A authority and SND-20B effect admission exist in the candidate, but controlled release remains incomplete |
| Owner                    | Tharsihan (Engineer B); execution lead assigns one writer per ticket                                                                                |
| Tracking                 | [Outreach — Sending](https://linear.app/provena-os/project/outreach-sending-524fd0686679); [ticket map](../outreach/linear-map.json)                |
| Target                   | V1 stored, recoverable sending and truthful Outreach/Settings controls                                                                              |
| Target branch            | `main` after recorded predecessor merges; a stack uses an explicitly recorded assignment base                                                       |
| Verified repository base | Current `origin/main` `1998700e`; local SND-01–19 candidate parent `b03dcd0d92ad46ba64b49d6511f46dac4c05a03c`                                       |
| Last verified            | `2026-09-13`; SND-20B checked against the candidate implementation; exact-head final gates run after this documentation checkpoint                  |
| Review cadence           | Before ticket assignment, after a material base change, at each migration handoff and release gate                                                  |

## Outcome and authority

A CPL launches the Role's reviewed sequence, sees each mailbox's actual progress,
and can pause, stop or resume without losing intent or claiming an unconfirmed
provider result. Provena controls the total mailbox/day allowance, releases frozen
batches through one worker, records actual sends/replies/bounces and supplies
truthful persisted Outreach and Settings views. The provider's autonomous follow-ups
remain inside a verified daily campaign ceiling and window.

The user approved the reviewed architecture baseline for implementation planning.
The execution lead records that later approval in the shared approval/status ledger;
older dated unsigned notices remain historical evidence until reconciled there.
This plan is Active after integrated delivery-graph review. Plan
approval and provider proof are separate: no ticket here authorizes a real order,
provider mutation, hosted activation, pilot send or candidate send.

The [shared execution plan](../outreach/execution-plan.md),
[execution state](../outreach/execution-state.md) and
[QA runbook](../outreach/qa-runbook.md) own cross-project dependencies, actual branch
bases, resource leases and approval/evidence records. This file owns SND-01 through
SND-20. Each phase is a ticket and intended PR-sized tested outcome. Integration
milestones group tickets; they are not substitutes for their acceptance criteria.

Success requires replay-safe launch/control/release, monotonically accounted real
sends, safe current-day authorization, independently recoverable observations and
reply handoffs, and usable persisted controls. Synthetic completion can precede
provider proof. Candidate release cannot precede required capability evidence and
Triage's separately owned durable consumer and persisted UI.

## Current evidence and scope

The bounded current-state and command inspection was refreshed against current
`origin/main` `1998700e` and the integrated PR #386 candidate. A table's presence
is not a working business flow, and candidate code is not on `main` until the PR
merges.

| Claim                                                                                                   | Checked evidence                                                                                                                                                                     | Planning consequence                                                                                                                              |
| ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Setup, mailbox identity, warm-up sync and database-backed Launch/Pause/Resume are implemented           | `apps/web/src/features/outreach/sending-actions.ts`, `packages/application/src/outreach-sending.ts`, M9 `20260908020000_provider_campaigns_and_launch_intents.sql`, and nearby tests | Preserve the existing commands and ordered intent/fencing. Checked intent is not provider execution or deployment evidence.                       |
| SND-06–16 provider preparation, authorization, release, observation, recovery and Member controls exist | Current `origin/main` `1998700e`, migrations through `20260908072000`, the registered workflows, protected database ports and provider-free application/database/browser suites      | All runtime-dependent effects remain independently default-off; checked code and tests do not establish provider capability.                      |
| SND-17 persisted Outreach controls and provider-progress views exist in the candidate                   | The integrated PR #386 candidate, `20260908073000_campaign_sending_state_read.sql`, protected database ports and focused unit/browser/database tests                                 | These changes are not on `main` until PR #386 merges and cannot activate provider effects.                                                        |
| SND-18 persisted Settings and Role health views exist                                                   | `20260908074000_settings_sending_health.sql`, `private.load_settings_sending_health`, the Role health projection and focused unit/browser/database tests                             | Complaint measurement remains unavailable; health evidence cannot activate sending.                                                               |
| SND-19 crosses the production ports only to the explicit capability gate                                | `apps/workflows/testkit/verify-outreach-production-journey.ts`, protected Publish/Enrichment/Launch/day-authorization ports and production-route browser acceptance                  | The journey ends at `proof_unavailable` with no activation, lead add, enrollment, observation, paid call or send.                                 |
| SND-20A adds default-empty release-evidence and authority ledgers                                       | `20260913160100_sending_release_capability_authority.sql`, operator CLI, protected commands and tests                                                                                | The substrate records no evidence or authorization by itself; SND-20B consumes it, while every controlled release action remains.                 |
| SND-20B gates exact spend-increasing sending effects                                                    | `20260913161000_sending_release_effect_admission.sql`, application admission port, workflows binding and concurrency tests                                                           | Activation, leads add/enrollment and individual Resume fail closed without exact live authority; hosted deployment and controlled release remain. |

The current candidate retains stored sequence link-insert fields and
`campaignLinkHrefForDomain`; preserve them in SND-02/17. Its allocated
`supabase/tests/36_sequence_link_inserts.test.sql` is existing coverage, not a
Sending test reservation. In the PR #386 candidate,
`packages/database/src/schema-compatibility.ts` has MIN `20260828111059`, MAX
`20260908074000`, MINIMUM_RUNTIME `20260908022000`, WEB_MIN `20260908074000`
and WORKER_MIN `20260908072000`.

In scope: architecture 4.1 systems S1–S9; Sending-owned migrations M8–M13;
requirements V1-OUT-70–96 and the listed existing-ID amendments; screens A–H and
Outreach's count/link portion of I. Publication, contact discovery, Triage tab/UI,
classification, outbound human replies, HeyReach, CSV suppression import, candidate
production and Owner A's lifecycle commands remain owned by their respective
projects. Sending integrates their named contracts rather than reading their tables
or creating substitute routes. No policy editing UI, workspace blocklist,
unsubscribe mechanism or new candidate pipeline state is introduced.

## Sources and invariants

| Authority                                                                                                                                                                                                                                           | Contract carried into every ticket                                                                                        |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| [Sending architecture 4.1](./architecture.md), [requirements](./requirements.md), [screens](./screens.md)                                                                                                                                           | Exact state, command, event, provider and visible behavior; dated clarifications supersede older shorthand.               |
| [Settled decisions](../outreach/decisions.md) and [binding alignment](../outreach/arch-alignment.md)                                                                                                                                                | Approved S2 total allowance, M1–M13 ownership/order, lock ranks, facet seams and compatibility floors.                    |
| [Due-diligence ledger](../outreach/architecture-due-diligence.md)                                                                                                                                                                                   | Prior defects, repairs and capability evidence still required; synthetic cases are not observed provider behavior.        |
| [Repository instructions](../../../AGENTS.md), [plan lifecycle](../README.md), [template](../_template.md)                                                                                                                                          | Vertical outcomes, safe state, exact bases, coordinated resources and truthful validation.                                |
| [Database architecture](../../DATABASE_ARCHITECTURE.md), [Supabase implementation](../../SUPABASE_IMPLEMENTATION.md), [TypeScript architecture](../../TYPESCRIPT_ARCHITECTURE.md), [workflow contracts](../../INNGEST_AND_INTEGRATION_CONTRACTS.md) | SQL authority, private command boundaries, revision checks, public package exports and durable identifiers-only handoffs. |

- One Provena campaign, one provider campaign per mailbox, at most three Role
  mailboxes. Launch and join prepare inactive campaigns; the release worker owns
  **every** lead push, including the first.
- Campaign `daily_limit` is the total Provena allowance for all steps, not remaining
  admission headroom. Thirty allowed with twelve sent means cap thirty and at most
  eighteen headroom; six of ten means cap ten and at most four. Updates, pause and
  resume preserve spent counts. Mailbox/account `daily_limit` is never written.
- One `ensureProviderCampaignDayAuthorization` path serves Launch, join, daily
  opening, Resume and Resume sends: pin current policy day/window/total/generation;
  prove inactive, configure, verify inactive/identity/limit/window, recheck current
  controls/time, activate in-window and read back. No raw activation shortcut.
- New days begin closed. Unattended provider expiry must independently prevent
  later sends. Renewal precedes empty-queue/capacity short circuits for existing
  follow-ups and never reuses the first-Launch email-eligible-member gate. Unknown
  history is not zero history; seven confirmed zero-send calendar days restart ten.
- Admission subtracts the union of actual sends and distinct outstanding obligations;
  scheduled-to-sent never frees another debit. Carry-over counts on its actual day.
  Unknown adds and prior controls remain liabilities until evidence resolves them.
- One ordered provider owner serializes campaign and lead mutations. Immutable
  transition/batch UUIDs, input hashes, exact claim tokens and generations fence
  settlement. A token cannot undo a remote in-flight request. Reconcile or compensate
  an older ambiguous mutation before a contradictory new one.
- Follow the complete shared lock order, strongest mode first, UUID order within
  ranks, including FK checks, triggers, mapping/hold/handoff descendants and audit/
  outbox writes. Discover IDs before locks; recheck predicates after all needed
  locks. Never acquire campaign parents after Person or enrollment descendants.
- Company suppression affects that Company only. Role/campaign pauses and mailbox
  health/unusable holds govern those scopes; a Person reply or suppression controls
  affected leads without halting unrelated mailbox traffic. Clearing one hold never
  erases another. A stop requires current scoped provider readback.
- Immutable facts survive late arrival and terminal state. Exact actual version/step/
  body needs actual outbound evidence; latest pointers, `lastStep`, campaign Completed
  or a successful webhook receipt cannot invent history or final-step delivery.
- Sending calls Enrichment's `invalidateContactMethodForBounce` over
  `ContactInvalidationStore`; it never imports Enrichment SQL or writes its contact
  outcome directly. Address invalidation and each named-member receipt are separate
  replay obligations.
- Reply and pending Triage handoff commit together. Publisher acceptance is not
  consumer acknowledgement. Missing Triage renders “Reply recorded; Triage
  unavailable”; no fixture destination is presented as live.
- Publish coordinates members and both facets through public ports on one database
  handle in one `REPEATABLE READ READ ONLY` transaction. Sending owns exactly one
  full facet at M13; before it, Sending is explicitly unavailable.

## Delivery graph and migration integration

M numbers below refer to the unchanged thirteen logical migrations, never invented
filenames or commit SHAs. Main has occupied the former first planned pgTAP number;
the shared reservation is **37–50** after the coordinated renumbering. Sending's
reservation is therefore **44–50** (M12 has two suites). Reconfirm that alignment
contains this allocation before creating a migration or test file.

| Migration                                                                 | Ticket | Depends on logical migrations | pgTAP reservation | Compatibility floor |
| ------------------------------------------------------------------------- | ------ | ----------------------------- | ----------------- | ------------------- |
| M8 policy/day ledger                                                      | SND-04 | M1; merges after M7           | 44                | MAX                 |
| M9 campaigns, ordered controls, day authorization and compatible effects  | SND-05 | M3, M8                        | 45                | MAX                 |
| M10 frozen release/reservations/address ownership                         | SND-08 | M9                            | 46                | MAX                 |
| M11 suppression and repeated lead controls                                | SND-10 | M1, M2, M10                   | 47                | MAX                 |
| M12 intake, observations, provisional conversations, handoffs and cursors | SND-11 | M7, M10, M11                  | 48, 49            | MAX and WORKER_MIN  |
| M13 Member commands, health and sole full facets                          | SND-16 | M12                           | 50                | MAX and WEB_MIN     |

Alignment 3.3 inserts reviewed correction delivery positions M9.C1–C4 between
M9 and M10 without creating M14–M17 or changing suites 44–50. Sending owns
M9.C3 / `20260908023000`, which completes SND-06's inactive Launch and
ready-mailbox-join recovery over M9 and extends suite 45. It follows M9.C2 and
raises MAX and WORKER_MIN only. M10 remains `20260908030000` and may merge only
after M9.C4. M11 remains one coherent `20260908040000` migration; unshipped
follow-up SQL must be folded into that file or receive another reviewed alignment
amendment. None of these allocations proves a worker or provider path is live.

The 2026-09-10 SND-15 implementation amendment allocates M12.C1 at
`20260908063000` and pgTAP suite 64. It is an additive forward correction over
the already-merged M12, not logical M14. It follows SND-07/PR #369's reserved
`20260908062000`; `20260908120000` through `20260908150000` remain reserved and
untouched. M12.C1 supplies SND-15-owned worker reads, fenced webhook state
merges, and the security-definer-only outbound evidence acknowledgement and
redaction store. That store is classified private personal content, is backup
exported, grants no runtime table access, and redacts address, subject, and body
evidence after ninety days through bounded worker cleanup. M12.C1 raises MAX
and WORKER_MIN.

The same-day webhook-recovery amendment allocates the worker-only forward
correction `20260908071000` and pgTAP suite 66. It follows Publish PS27's
parallel `20260908070000` position at fan-in even though the two branches may
be authored concurrently. It adds connection/public-id discovery and consumes
only a completed exact operator task as the immutable resume-effect subject;
it does not amend M12.C1, change the probe-owned connection status, or raise
WEB_MIN. MAX and WORKER_MIN move to `20260908071000` only after `070000` is in
the integrated migration chain. The same migration exposes the worker-only,
exact-task `authorize_sending_webhook_resume` operator door documented in the
operations runbook; it completes no provider effect itself.

This slice does **not** complete §3.9.0 secret rotation. Rotation remains an
open SND-15 architecture gap: the checked configuration has neither a durable
secret-version identity nor a command that could serve as its immutable update
subject. Do not derive or persist an ad hoc secret hash. A later reviewed slice
must define that identity and its operator transition before rotation can call
the provider.

The provider-state recovery amendment allocates the worker-only forward
correction `20260908072000` and pgTAP suite 67, strictly after webhook recovery
at `071000`. It blocks release and appends an ordered Pause when a provider
campaign's confirmed daily limit or window drifts, and marks a definitely
missing campaign unusable with durable holds and operator work without creating
a replacement. It also scans every DB-known lead under a durable suppression
hold, including rows with no open control, so a late accepted active lead gets a
fresh fenced Stop. The canonical five-minute worker composes inbound, outbound
and attribution processors together; configuration absence remains fail closed.
The scan includes canonical `suppressed` rows after a confirmed Stop. Under the
provider-campaign lock, missing/retired mappings are refused and an open Stop is
reused only for the exact current campaign. A drift readback already proving
Paused still advances the desired generation and records a terminal ordered
Pause, so an older Activate or Resume cannot project current state.
Suppression now enters Company then every scoped provider-campaign lane before
its existing Person/safety/descendant cascade, so the transition foreign key
cannot invert recovery. Suppressed-lead settlement enters that same
provider-campaign lane before locking the enrollment and rechecks email
eligibility, membership/campaign/mailbox identity,
the live suppression hold, terminal state, and absence of a newer enrollment;
a reply, completion, or successor that wins before record makes the read stale
without changing provider identity or creating work.
SND-16's independently reserved `20260908065000` migration is numerically before
Publish `070000`, webhook `071000`, and this `072000` correction. Integration
must retain that timestamp order; this amendment does not renumber or silently
move SND-16 even though the ticket manifest's feature handoff remains later.

MAX moves with every migration. In the original M1–M13 positions WEB_MIN moves
only at M3, M6, M13 and WORKER_MIN only at M4, M7, M12. Alignment 3.3 additionally
moves the correction floors exactly as its cumulative table specifies. Fixed
logical order is **M1 → M2 → … → M13**; delivery order after M9 is
**M9 → M9.C1 → M9.C2 → M9.C3 → M9.C4 → M10**, even where prerequisite rows
permit independent preparation. Wave 0 has no migrations; wave 1 is M1–M7; wave 2
is M8–M10; wave 3 is M11–M13. Tickets without migrations may merge when their
actual dependencies and compatibility tests allow. Future SQL corrections after a
migration is merged require lead review of the delivery graph; never rewrite an
applied migration or silently add an unallocated fourteenth migration. Each
correction, M10 and M11 rebases onto the immediately preceding merged head and
passes both clean replay and previous-main upgrade validation before the next
position enters review.

Each migration ticket includes its complete owned SQL objects and protected
commands, application/database adapters, domain validation, privilege/catalogue
and behavior tests, retention/backup classification, Prisma projection and revision
work. Later consumer tickets wire tested capabilities into additional workflows or
screens; no intermediate ticket exposes an incomplete safety path. SND-11 provides
a useful durable authenticated inbox while absent fact processors remain pending;
it cannot finalize a known fact merely because its consumer has not landed.

### Branch and dependency conventions

`I` below is the recorded `main` tip after all listed predecessors have merged.
The execution lead records that actual branch and full head SHA in execution-state
before assigning work. An optional stack uses an explicitly recorded predecessor
branch/PR and SHA at assignment; no Outreach integration branch is assumed. `M7`
means the cross-project ticket that hands off logical migration 7; the lead maps
it to the exact Enrichment ticket/PR. Other M references work the same way.
`SEQ-DIFF`, `OWNER-A-ARCHIVE`, `B-A1-READ-CONSUMER` and `TRIAGE-READY` are named
external handoff contracts to be mapped centrally, not invented implementation
inside Sending. `SEQ-DIFF` is tracked as
[PRO-96](https://linear.app/provena-os/issue/PRO-96/seq-diff-show-reviewed-copy-changes-before-save-mark-reviewed-and).
It specifically covers the combined Save, mark reviewed
& resume path: refreshed main still submits directly in `sequence-editor.tsx`,
whereas the separate re-tick already opens `RetickReviewDialog`. Existing completed
history/re-tick issues do not satisfy this distinct handoff. Compare the proposed
unsaved payload against the exact last reviewed version before any write; confirm
saves that same reviewed payload then resumes using returned version/lock, cancel
writes nothing, and edit/stale/failure cases cannot bypass confirmation. The
campaign-sequences owner extends its current unit/E2E coverage and hands off the
verified behavior to SND-07/17/19.

The branch for SND-NN is `feat/snd-NN-<slug>` using the lowercase slug in the table.
A table base of I after SND-NN means the recorded main tip containing that
predecessor, not an automatically created stack. Every actual base
SHA is **unassigned** until the base exists; record the full SHA before work and
again after a rebase. The verified repository SHA dates evidence and is not a
fictional future branch point. A stacked PR targets its immediate predecessor.
At fan-in, the execution lead verifies the listed prerequisite merges on main
and records the head; an author never silently cherry-picks sibling work. If a
stack is explicitly assigned, its PR targets the recorded immediate predecessor.

| Ticket | Slug / bounded outcome                                               | Git base         | Additional dependency / entry                                                                         | Owner / status                                           |
| ------ | -------------------------------------------------------------------- | ---------------- | ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| SND-01 | `day-policy-model` — executable accounting and proof preparation     | Historical I     | Reviewed S2 direction                                                                                 | Done on main                                             |
| SND-02 | `copy-conformance` — shared preview/send serialization               | Historical I     | Campaign-copy contract                                                                                | Done on main                                             |
| SND-03 | `provider-contracts` — injected adapter/recovery contracts           | Historical I     | SND-01 proof matrix                                                                                   | Done on main                                             |
| SND-04 | `stored-day-policy` — M8 canonical day ledger                        | Main through M7  | SND-01; M1–M7 merged                                                                                  | Done on main at M8                                       |
| SND-05 | `ordered-campaign-controls` — M9 durable controls/fences             | Main after M8    | M3, Enrichment M4 executor; SND-02/03 contracts                                                       | Done on main at M9                                       |
| SND-06 | `launch-and-mailbox-join` — recoverable inactive preparation; M9.C3  | I after M9.C2    | SND-02, SND-03; exact correction frontier                                                             | Done on main; provider gate remains default-off          |
| SND-07 | `current-day-activation` — shared authorization and pause/resume     | I after SND-06   | SND-01; SEQ-DIFF for integrating edited Resume                                                        | Done on main; capability proof remains absent            |
| SND-08 | `frozen-release-command` — M10 atomic batch/debits                   | I after M9.C4    | SND-04; release tested with closed authorization by default                                           | Done on main; release gate remains default-off           |
| SND-09 | `release-and-recovery` — sole lead-push worker                       | I after SND-08   | SND-03, SND-06, SND-07 and M12 integrated                                                             | Done on main; release gate remains default-off           |
| SND-10 | `scoped-suppression-controls` — M11 repeated stops/holds             | I after SND-08   | M1/M2 normalized cascade; SND-07 control contract                                                     | Done on main                                             |
| SND-11 | `durable-webhook-observations` — M12 protected intake/facts          | I after SND-10   | M7 invalidation contract; SND-03 schemas                                                              | Done on main                                             |
| SND-12 | `actual-send-history` — factual sent settlement and attribution      | I after SND-11   | SND-08, SND-03 outbound contract                                                                      | Done on main                                             |
| SND-13 | `bounce-and-complaint-facts` — replayable bounce/suppression         | I after SND-11   | M7; SND-10; supported complaint source remains gated                                                  | Done on main; complaint proof remains gated              |
| SND-14 | `pending-reply-handoffs` — recoverable matched/unmatched capture     | I after SND-11   | SND-10; Triage port contract, not TRIAGE-READY                                                        | Done on main; Triage remains external                    |
| SND-15 | `fair-history-reconcile` — complete paged recovery                   | I after SND-11   | SND-09 and SND-12/13/14 integrated before completion                                                  | Done on main                                             |
| SND-16 | `member-controls-and-facets` — M13 persisted row actions/reads       | I after SND-11   | SND-10/12/13/14, Publish base coordinator; final table binding belongs to PUB-11                      | Done on main                                             |
| SND-17 | `outreach-sending-controls` — Launch and mailbox progress            | I after SND-16   | SND-06/07/09/15; PUB-11; SEQ-DIFF                                                                     | Present in PR #386 candidate; merge pending              |
| SND-18 | `settings-sending-health` — trustworthy Settings/health              | I after SND-16   | SND-15; leased Settings/translation paths                                                             | Present in PR #386 candidate; merge pending              |
| SND-19 | `outreach-integration-qa` — cross-system synthetic acceptance        | I with SND-01–18 | Publish/Enrichment integration; OWNER-A-ARCHIVE and B-A1 consumer evidence or explicit held scenarios | Present in PR #386 through external gate; SND-20 pending |
| SND-20 | `sending-release-evidence` — capability proof and controlled release | I after SND-19   | Separate environment/provider/pilot/send authority; TRIAGE-READY before candidates                    | Operator + release lead / Planned                        |

### Parallel packets and resource leases

Wave-0 SND-01/02/03 are independent authoring packets with separate modules and
fixtures. After SND-05, Launch/day controls (06→07) and release (08→09) can develop
in parallel. SND-10 follows M10 and can run beside release-worker preparation.
After SND-11, send, bounce and reply consumers (12/13/14) use separate use-case
modules and synthetic fixture sets; one integrator owns their common router.
SND-15 recovery can develop against those stable ports, and SND-16/17/18 UI work
can use explicit fake/unavailable models before their merge dependencies exist.
Only an integrated, tested fan-in satisfies a phase exit.

| Path/resource lease                                                                                  | Tickets                                      | Coordination                                                                                                                 |
| ---------------------------------------------------------------------------------------------------- | -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `packages/domain/src/sending/` and corresponding tests, new policy models                            | 01, 04, 08, 12, 16                           | Assign distinct files; common model changes require consumer review.                                                         |
| `packages/application/src/sending/serialize-campaign.ts`, shared copy resolver and preview consumers | 02, campaign-sequences                       | One writer owns resolver extraction and both executors; preserve existing copy/link behavior from refreshed main.            |
| `packages/integrations/src/outreach/instantly/`, injected fixtures                                   | 03, 06, 07, 09, 15                           | SND-03 owns initial schemas/client exports; later additions lease exact files. No direct SDK calls from workers.             |
| `supabase/migrations/`, `supabase/tests/`, database Prisma/revision/export files                     | 04, 05, 08, 10, 11, 16 plus sibling projects | One migration integrator; reserve order before filename creation. Shared generated outputs never have concurrent writers.    |
| Shared provider-effect domain/application/database stores and `packages/testkit` effect fakes        | Enrichment M4, 05                            | Exclusive compatible-extension lease; rerun provisioning and Enrichment tests at handoff.                                    |
| Outbox registry, workflow function registry, worker composition/config and database handle           | 05–15, Enrichment                            | One current integration writer; authors hand off reviewed registration patches. Generic lane only; no A2/A3/A4 lane changes. |
| `apps/web/src/features/outreach/`, Publish Members assembly, `apps/web/messages/en.json`             | Publish, 16, 17, campaign-sequences          | Lease components and locale keys explicitly; Publish keeps coordinator ownership.                                            |
| `apps/web/src/features/settings/` and Instantly view model/copy                                      | 18, Enrichment Settings                      | Separate Crust/Instantly components; serialize shared loader/locale changes.                                                 |
| Root lockfile, package exports and architecture catalogue docs                                       | All                                          | Execution lead integrates; no incidental dependency upgrades.                                                                |
| Local Supabase/Docker, ports 3000/3001 and Inngest, browser fixtures                                 | All validation                               | One stateful QA lease; verify local targets, never reset another contributor's database or stop their processes.             |
| Provider/hosted credentials, subscription, domain, inbox and send window                             | 20 only under recorded authority             | Operator owns targets and cost/send budget; no secret values in Git, tickets, step outputs or handoffs.                      |

A local agent handoff includes ticket ID, base branch/full SHA, owned paths, contract
changes, completed and pending checks, sanitized failing cases, migrations/revision
head, lease release and the next exact action. The execution lead arbitrates shared
files and maps Linear links. Do not touch unrelated `.claude/` work.

## Phase details

The phase bodies below preserve the reviewed acceptance contract. For SND-01–05
they are historical delivery records; planned commands and unchecked criteria do
not override the current status table above. Every remaining phase still supplies
narrow tests plus its applicable repository gates, with tracking links and actual
base SHAs recorded centrally before execution.

### SND-01 — Make daily allowance and proof obligations executable

**Outcome:** A deterministic policy/accounting model and bounded provider-proof
worksheet distinguish permitted local admission from unproven physical enforcement.
**Base branch/PR:** I. **Depends on:** Reviewed S2. **Tracking:** See the shared Linear ticket map.
**Owned paths:** New domain Sending policy/time models and tests; synthetic testkit
clocks; Sending-specific proof cases submitted to the shared QA runbook owner.

**Acceptance:** Test 10/14/18/22/26/30, lower reported limits, seven confirmed zero
calendar days, unknown-day refusal, DST transitions, weekends, exact opening/closing,
late start, stale prior-day attempts and paused edit horizons. Retain the five old
release-only counterexamples as rejected proof cases. Distinct obligations remain
spent through scheduled→sent, carry-over and replay. Cap 30/12 and 10/6 examples
preserve totals; reducing a ceiling below spent grants zero headroom. Drain is an
estimate only when evidence/horizon permits it.

**Validation:** V-domain and V-check; no provider/network call. **Exit/recovery:**
Publish models, synthetic vectors and expected observations for every S2 capability;
missing proof keeps availability false. Roll back an unused model normally; never
use a passing model as activation evidence. **Handoff:** SND-03/04/07/08 get the
same policy vectors and frozen time cases; SND-20 receives early proof preparation.

### SND-02 — Serialize the same reviewed copy the CPL previews

**Outcome:** A shared resolver and serialization use case produce canonical provider
copy equal to the preview for the same saved inputs.
**Base branch/PR:** I. **Depends on:** Existing copy contract. **Tracking:** See the shared Linear ticket map.
**Owned paths:** Application serializer/resolver, existing preview consumer,
integration sanitizer boundary and their conformance tests; shared exports by lease.

**Acceptance:** Resolve the closed single-brace registry, retain only candidate
first-name provider substitution, append `composeSenderClosing` once, convert day
offsets to gaps and use the reviewed follow-up subject shape. Preserve refreshed-main
link insertion/sanitization behavior. Refuse missing usable names, top-level bare
text, unsupported variables or unsendable copy. Keep historical version/sender
inputs immutable. No sequence copy is sent or saved as a side effect.

**Validation:** V-domain, V-application, existing copy conformance executors and
V-check; V-UI when the shared preview changes. **Exit/recovery:** Preview and serializer
match on canonical documents and refusal cases; restore prior resolver if the
conformance fails. **Handoff:** Versioned serializer contract and fixtures to 05/06;
campaign-sequences retains diff/review ownership.

### SND-03 — Add injected provider contracts and prepare bounded proof capture

**Outcome:** Campaign, scoped lead-control, webhook and complete mail-page adapter
operations are testable through injected transport and explicit unavailable outcomes.
**Base branch/PR:** I. **Depends on:** SND-01 proof matrix at exit. **Tracking:** See the shared Linear ticket map.
**Owned paths:** Sending campaign port, Instantly adapter modules/schemas/fixtures and
public exports; workflow composition interface only by lease.

**Acceptance:** Exercise documented SDK methods and bounded payload validators with
synthetic fixtures; distinguish documented, historically observed and unresolved
capabilities. Test inactive create, day configuration/readback, explicit lead scope,
nullable mail links, full paging, 401/403/429/5xx/timeouts and redacted telemetry.
There is no mailbox limit write, workspace blocklist, tracking/unsubscribe enable,
SDK automatic mutation retry or unclaimed provider mutation. Unknown enum values stay
unknown. Prepare operator-run proof steps/output schemas for cap/window/reset/reopen,
exact history, complaint source, threading/resume and Reassign; do not execute them.

**Validation:** V-integrations, V-check. **Exit/recovery:** Injected-fetch tests prove
wire contracts, not live capability; missing proof/configuration remains unavailable.
Keep new composition disconnected from actual sending until its owning workflow and
release gates are satisfied. **Handoff:** Port schemas, provider-proof evidence slots
and sanitized fixture provenance for 06–15 and 20.

### SND-04 — Store canonical mailbox-day policy and evidence (M8)

**Outcome:** Protected reads expose the stored target policy and canonical mailbox/day
ledger inputs, without releasing or activating anything.
**Base branch/PR:** I at M7. **Depends on:** SND-01, M1–M7 merge. **Tracking:** See the shared Linear ticket map.
**Owned paths:** M8 SQL/pgTAP 44, policy domain/application/database reader and tests,
Prisma/revision/backup classification; AGENTS/README current-cap wording by lead lease.

**Acceptance:** Store cap 30, ramp/window/thresholds, canonical timezone/window
snapshots and ledger uniqueness; widen required delivery/suppression vocabulary,
first-sent and reply-address fields. Assert obsolete suppression values are absent
before rewriting checks; otherwise fail migration with an explicit repair handoff.
No silent production cleanup. Preserve original policy readiness operands and use
actual policy-day dates, complete zero days and unknown evidence distinctly.

**Validation:** V-database, V-foundation, V-check; catalogue/grants/RLS and policy
reader compatibility tests. **Exit/recovery:** M8 independently upgrades a disposable
baseline and old permitted readers remain compatible. MAX advances only as allocated.
Recover by forward repair; do not erase ledger facts or claim the hosted cap changed.
**Handoff:** Actual migration filename/head, catalogue and policy vectors to 05/08.

### SND-05 — Persist ordered campaign controls and compatible fenced effects (M9)

**Outcome:** Launch, pause, resume, join and current-day authorization requests become
immutable durable commands whose worker settlement rejects stale ownership.
**Base branch/PR:** I containing SND-04. **Depends on:** M3, M4 executor, SND-02/03. **Tracking:** See the shared Linear ticket map.
**Owned paths:** M9 SQL/pgTAP 45; campaign/control/serialization models and repositories;
shared provider-effect implementation/fakes under exclusive lease; outbox schemas.

**Acceptance:** Preserve Publish's exact eligible-member Launch body and review
arithmetic. Own all M9 campaign, transition, ordered-control and authorize_day
projection objects, unique live mailbox/Role/Company association, immutable inputs/
hash and generation. Persist intent before effects; unique transition UUID is the
subject. Claim/complete/fail/ambiguity/release paths enforce compatible tokens and
fences while old provisioning and Enrichment's completion-delegating settlement
remain correct. Test stale takeover, changed input, two equal-name candidates,
late create/activate/pause, reauthorization and operator-task subject constraints.

**Validation:** V-database, V-application, V-foundation, V-check plus shared effect
and provisioning/Enrichment regression suites. **Exit/recovery:** Complete protected
commands and fake-driven ordered executor are usable. M9 replaces already-callable
Launch/Pause/Resume functions: do not deploy it behind exposed legacy actions before
matching SND-06/07 consumers, recovery and controlled failure UX are integrated,
unless a reviewed truthful availability guard already prevents those actions. A
new button being absent is not an exposure guard. No extra migration or speculative
feature flag is implied. Preserve ambiguous effects for reconcile/operator evidence
rather than deleting them.
**Handoff:** M9 head, effect compatibility matrix and queue ownership to 06/07/08/10.

### SND-06 — Recover Launch and ready-mailbox join without pushing leads

**Outcome:** Durable Launch or ready-mailbox join reaches safely prepared inactive
provider campaigns with named progress/failure and replayable retry.
**Base branch/PR:** I containing SND-05. **Depends on:** SND-02/03. **Tracking:** See the shared Linear ticket map.
**Owned paths:** `launch-campaign-v1` consumer/application composition and tests;
registered generic-lane envelopes and shared worker composition by lease.

**Acceptance:** Pin copy/sender/safety inputs before create; create one campaign per
ready mailbox, up to three, and reconcile uncertain create by ID or unique name.
Two name matches remain ambiguous. Ready mailboxes added after Launch join without
relaunch; cold mailboxes wait. Missing/deleted campaigns are not automatically
recreated. Failure at each stage survives reload/retry without a duplicate order,
create or debit. Final activation delegates to SND-07; there is no lead-add call.

**Validation:** R-registry in this phase; V-workflows, V-application, V-foundation, V-check using fake adapters
and `InngestTestEngine`; failure after each durable/HTTP boundary. **Exit/recovery:**
Missing proof leaves prepared/Scheduled or controlled failed state; retain intent and
reconcile before retry. **Handoff:** Registered consumer/progress fixtures and exact
transition identities for 07/17; no new provider order is performed.

### SND-07 — Gate every activation on today's verified allowance and controls

**Outcome:** One reusable day-authorization and pause/resume workflow enforces the
approved ordered protocol in fake-backed execution.
**Base branch/PR:** I containing SND-06. **Depends on:** SND-01; SEQ-DIFF for edited-Resume integration.
**Tracking:** See the shared Linear ticket map. **Owned paths:** Day-control application use case,
ordered launch/pause/resume worker paths and tests; no independent activation adapter.

**Acceptance:** Cover all five callers; inactive → configure current total/window →
verify → fresh time/review/lifecycle/scope checks → activate/readback. Test midnight,
Friday expiry, DST, stale delayed prior-day mutation, configuration drift, lower cap,
failed readback, unchanged spent counts, seven-zero-day restart and proof unavailable.
Follow-up-only campaigns renew before queue/capacity checks, without first-Launch
eligible-member gating. A lead reply hold blocks that lead, while Role/mailbox holds
block broader activation. Resume sends while Role paused clears only its eligible
health hold and leaves the provider paused. Edited resume uses reviewed copy and
recomputed remaining obligations; no lead push.

**Validation:** R-registry in this phase; V-application/workflows, V-foundation, V-check. **Exit/recovery:** All
activation entrances fail closed under stale/missing evidence. Keep older ambiguous
controls visible, reconcile/compensate before contradictory activation. **Handoff:**
Current-day authorization contract and time/race cases to 09/10/15/17/20.

### SND-08 — Freeze release decisions, address ownership and debits atomically (M10)

**Outcome:** `release_members` returns one immutable recoverable batch or a precise
refusal, with no duplicate debit and no provider call inside its transaction.
**Base branch/PR:** I containing SND-05. **Depends on:** SND-04; M9. **Tracking:** See the shared Linear ticket map.
**Owned paths:** M10 SQL/pgTAP 46, release policy/application/database use case and
settlement port, frozen batch/reservation/address models and tests.

**Acceptance:** Lock shared parents/Person/ledger/membership/enrollment in order,
recheck selected personal verified noninvalid address, normalized Company suppression,
review/lifecycle and exact current-day authorization. Commit safety checks, frozen
members/names/contact/address, pending enrollments and distinct obligations together.
Same request returns its original batch/outcomes even after members leave the queue;
changed hash conflicts. Own immutable mailbox trigger and historical normalized
mailbox/address ownership. Per-item not-observed/accepted/definitely-refused evidence
is distinct; bounded absence and aggregate counts never identify rejected members.

**Validation:** V-database/application, V-foundation, V-check; two-session ledger,
Person invalidation, suppression insertion and replay races. **Exit/recovery:** Every
prepared/ambiguous batch can be discovered and settled without repicking members.
No light Sending facet appears here. Retain uncertain add/cancellation liabilities
and history through rollback. **Handoff:** M10 head/frozen payload contract to 09/10/12.

### SND-09 — Release and recover every lead batch through one worker

**Outcome:** The stored-window thirty-minute release worker alone pushes new leads,
recovering unfinished batches before fresh admission.
**Base branch/PR:** PR #334 stacked on M12/PR #336. **Depends on:** M12 before merge. **Tracking:** See the shared Linear ticket map.
**Owned paths:** `release-sends-v1`, release orchestration/fakes and ordered add handler;
registrations/composition by lease.

**Acceptance:** Consider day renewal for existing follow-ups before empty-queue or
capacity exits. Verify day/generation/safety again before HTTP. Add only frozen
inputs through the ordered owner; batch UUID is effect subject. Crash before HTTP,
timeout after add, delayed visibility, partial pages and takeover recover the same
batch. Suppression during HTTP retains cancellation until definitely refused or
accepted then stopped/read back. Accept only consistent connection/campaign/mailbox/
address/custom-ID evidence. Late publication needs no relaunch; mailbox remains sticky.
The database-authored batch request hash is the ordered-control fingerprint. An
expired claim with no dispatch marker is safely requeued under its current
fences; once marked, recovery remains reconcile-only. Permanent refusal halts
the mailbox, unauthorized refusal disconnects the provider connection, and both
atomically settle the control/batch and raise a deduplicated operator task.

**Validation:** R-registry in this phase; V-workflows/application, V-foundation, V-check; deterministic crash
matrix and real two-session claim/recovery/dispatch-fence test. **Exit/recovery:** Startup and repeated
runs find never-pushed as well as pushed unfinished work; inactive/proof-blocked
composition adds nothing. Stop new admission and recover outstanding evidence on
failure. **Handoff:** Batch-recovery cursors/outcomes and no-duplicate-debit proof to 15/19.

### SND-10 — Converge Company suppression and repeated scoped lead controls (M11)

**Outcome:** Suppression and independent hold causes create durable provider controls;
repeated stop/resume cycles each require their own current readback.
**Base branch/PR:** I containing SND-08. **Depends on:** M1/M2, SND-07. **Tracking:** See the shared Linear ticket map.
**Owned paths:** M11 SQL/pgTAP 47, shared normalized suppression body by lease,
triggered suppression use case, enrollment control/hold stores and `stop-enrollment-v1`.

**Acceptance:** Preserve replacement M1→M2→M11, every normalized matching Person and
Company scope. Worker-triggered suppression accepts attributable complaint evidence
only; Member Not Interested remains the existing Member command. Transition UUIDs
make stop→resume→stop distinct. Role pause, mailbox health/unusable and reply holds
coexist; clearing one never clears another. Explicit provider campaign scope is
mandatory. No stop completion from absent sends or stale status 3. Pending adds
retain liability until resolved. Descendant-only cross-Role work appends intent and
lets another worker acquire campaign ancestors, avoiding lock inversion.

**Validation:** R-registry in this phase; V-database/application/workflows, V-foundation, V-check; retain
Publish suppression tests, two-Company races, stop/add overlap, delayed stale resume
and two unsuccessful readbacks→operator task. **Exit/recovery:** New releases close
on durable safety intent immediately; physical cessation stays pending until proof.
Resume continuation remains capability-gated. **Handoff:** Holds/control port and M11
head to observations, Member controls and Owner A archive integration.

### SND-11 — Persist authenticated webhook intake and fenced observation contracts (M12)

**Outcome:** An authenticated delivery survives failure as durable replayable inbox
work, with complete protected observation/reply/cursor persistence ready for consumers.
**Base branch/PR:** I containing SND-10. **Depends on:** M7, SND-03. **Tracking:** See the shared Linear ticket map.
**Owned paths:** M12 SQL/pgTAP 48/49; observation/provisional-conversation/handoff/cursor
stores and all owned fact reducers; webhook contract, route, processor and config by lease.

**Acceptance:** Deliver the full M12 invariant bundle, including ownership/RLS/grants,
claim-token acceptance/finalization, identity matcher, protected evidence references,
fact application markers and reply+handoff atomicity. Route reads ≤64 KiB once with
503→401→413→400→2xx, non-enumerating public ID/bearer failure, no-store and stable
content dedupe. Known facts awaiting a consumer stay pending; informational/unknown
facts finalize without mutating domain state or creating the wrong generic task.
The global scan-shaped processor has concurrency four, eight bounded attempts and
one-minute recovery. Invalid known payloads, unmatched identity and retryable failures
remain distinct. Payload retention is 30 days and dedupe seven; historical facts
needed for evidence outlive disposable transport according to classification.

**Validation:** R-registry in this phase; V-database/contracts/workflows, V-foundation, V-check; poisoned
identity, nullable keys, wrong connection, expired worker, duplicate receipt, row
permissions, retention references and raw-body ordering tests. **Exit/recovery:**
Durable intake works end to end against local synthetic input; no fabricated sent
history or unimplemented known-event success. WORKER_MIN changes here. **Handoff:**
M12 contracts/head and separate module leases to 12/13/14; no provider subscription created.

### SND-12 — Record actual sends and recover exact historical attribution

**Outcome:** Sent observations update actual-day/contacted facts once and preserve
uncertain version/content separately until supporting outbound evidence arrives.
**Base branch/PR:** I containing SND-11. **Depends on:** SND-08, SND-03. **Tracking:** See the shared Linear ticket map.
**Owned paths:** Send/completion observation application handlers, outbound attribution
use case and fixtures; common router integrated by one lease holder.

**Acceptance:** Record late sends after reply/stop/bounce without reopening state;
freeze mailbox identity and first-send/contacted once. Two distinct sends never
collapse solely by enrollment/current-position. Provisional message IDs and missing
body/version/step remain explicitly unavailable; no current serialization pointer
or timestamp epoch guesses actual content. Bind identity-consistent outbound facts
and immutable sent execution history. Completion needs supported final-step evidence
and active no-reply state; campaign expiry Completed alone completes no member.
Use occurrence time for sending day and creation time for page bounds.

**Validation:** V-application/workflows, V-foundation, V-check; reorder/duplicate,
multiple lost callbacks, delayed copy reevaluation, nullable provider links and old
reassigned history. **Exit/recovery:** Unknown attribution is preserved and surfaced;
full-history provider proof remains open. Replay durable facts after consumer repair
rather than synthesizing history. **Handoff:** Fact identity/coverage semantics to 15/16/20.

### SND-13 — Apply hard bounces and supported complaint facts safely

**Outcome:** Bounces invalidate the exact address and complete each named-member
projection independently; supported complaint evidence uses Company-scoped suppression.
**Base branch/PR:** I containing SND-11. **Depends on:** M7, SND-10. **Tracking:** See the shared Linear ticket map.
**Owned paths:** Bounce/complaint application handlers and tests; Enrichment invalidation
port consumption, no Enrichment SQL or contact writers.

**Acceptance:** Persist bounce evidence before calling Enrichment's use case in the
same sensitive step; replay the pair when global invalidation succeeded but the
named-member receipt did not. Test two Companies, bounce before sent, after reply,
reassigned old lead, same-address successor and different new address. Preserve
terminal history; soft bounce changes no contact/member outcome and no bounce
suppresses the Person. Only an established attributable complaint contract may
mutate complaint/suppression facts; absent capability remains unavailable, not zero.

**Validation:** V-application/workflows, V-foundation, V-check with M7/M11 contract
regressions. **Exit/recovery:** Durable pending invalidation can retry without losing
either receipt; mismatch creates operator evidence. Keep complaint processing inactive
until SND-20 evidence exists. **Handoff:** Bounce-pair replay cases, measurement
availability and safe fact outputs to 15/16/18.

### SND-14 — Capture matched and unmatched replies with pending Triage handoffs

**Outcome:** Reply evidence is durable and safety actions converge even while Triage
classification and its UI are absent.
**Base branch/PR:** I containing SND-11. **Depends on:** SND-10; reviewed Triage port contract.
**Tracking:** See the shared Linear ticket map. **Owned paths:** Reply/unattributed-inbound handlers,
conversation binding and handoff dispatch/recovery use cases and tests.

**Acceptance:** Validate connection/campaign/mailbox/historical lead/address/custom ID
together; conflicting thread identity never becomes an address-only cross-Company
merge. Provisional enrollment conversations have stable owner identity; null thread
is not a dedupe key. Different reply addresses are evidence, not new contacts.
Reply+message+pending handoff+IDs-only intent commit atomically. Stop the applicable
current membership/successor and other same-Person memberships at this Company;
preserve historical terminal dispositions and other Companies. Retry/backfill is
bounded/fair, acknowledgement matches reply/generation and publication never accepts
work on Triage's behalf.

**Validation:** V-application/workflows, V-foundation, V-check; duplicate/late/unmatched,
thread binding conflicts, pending-add reply and absent consumer scenarios.
**Exit/recovery:** Stored replies remain pending/unavailable truthfully; no Triage tab,
classifier, human reply-send or fixture link is added. **Handoff:** Exact handoff/read
contract to Triage owner and pending recovery fixtures to 15/16/19.

### SND-15 — Reconcile complete history fairly through outages

**Outcome:** A bounded run resumes every unfinished resource without starving busy
or late resources and converges controls, batches and observed facts.
**Base branch/PR:** I containing SND-11. **Depends on:** SND-09/12/13/14 integrated.
**Tracking:** See the shared Linear ticket map. **Owned paths:** `reconcile-sending-v1`, fair cursor
orchestration, subscription/lag adapters and synthetic recovery scenarios.

**Acceptance:** Five-minute/event invocation, one worker, bounded sensitive-step
budget, stable per-resource upper bounds/page tokens and oldest-incomplete fairness.
Scan all inbound/outbound, never latest-only or fifteen-minute-overlap-only; do not
advance a watermark past unfinished pages. Share the email endpoint budget across
inbound, outbound and attribution callers. Recover never-pushed batches, prior control
liabilities and pending Triage handoffs. Renew follow-up-only days before queue exits;
limit/window drift queues ordered pause and blocks release. Subscription create adopts
one exact URL, duplicates stay ambiguous, deletion creates operator work rather than
automatic recreate. Merge webhook health keys without replacing identity; warm-up
probe alone owns connection status. Delivery logs prove transport lag, not content.

**Validation:** R-registry in this phase; V-workflows/application/integrations, V-foundation, V-check; multi-page
backlog > overlap, 429 budget pressure, crash mid-page, cursor replay, zero-new-member
renewal and missing campaign tests. **Exit/recovery:** Progress and incomplete coverage
are durable; health/allowance stay unknown where evidence is incomplete. **Handoff:**
Recovery metrics/cursors and staged-outage fixtures to 16/18/19/20.

### SND-16 — Deliver protected Member controls and complete Sending facets (M13)

**Outcome:** Protected commands and the sole full Sending facet expose current
state and guarded Stop, Resume and Reassign outcomes; sibling-owned row components
are ready for Publish's final table binding.
**Base branch/PR:** I containing SND-11. **Depends on:** SND-10/12/13/14 and Publish Members coordinator.
**Tracking:** See the shared Linear ticket map. **Owned paths:** M13 SQL/pgTAP 50, health evaluation,
four Member commands, full facets/mailbox/Role/Settings projections, application/
database ports, row actions and two dialogs. Publish retains final table/summary binding
ownership in PUB-11; this phase hands off the components and contract without a
second table writer or temporary public route.

**Acceptance:** Active-pair scope on every command/read, exact controlled refusals,
health thresholds over seven calendar days of complete evidence, unknown complaints
nullable. Resume mailbox clears only health holds; Role pause and reply holds stand.
Reassign requires a `mailbox_unusable` source (SS33), explicit sender acknowledgement,
confirmed old stop and immutable successor/no overlap; it remains disabled until
next-unsent-step capability proof. A `mailbox_health` threshold halt (SS34) uses
Resume sends and cannot enable Reassign; test the protected command and component
refusal as well as the unavailable capability. This is the 2026-09-06 consistency
clarification of the existing settled mockup decision, not a new product choice.
Facet selects nonterminal else latest terminal
by `(created_at,id)` descending; successor dominates old history. Summary unmatched
count survives an empty page; pending attribution/handoff/conflict stays explicit.
Publish reads all facets on the same read-only repeatable-read handle, with no SQL
leak into application or separately pooled reads. B-A1 contacted uses first confirmed
send; no export counts. No per-member Resume for a campaign pause.

**Validation:** V-database/application/web, V-foundation and V-check; command races,
identity revocation, stale successor, unavailable facets, component accessibility
and snapshot concurrency. PUB-11 performs V-UI/computer-use on the actual mounted
route after this handoff; that joint checkpoint precedes final tab acceptance.
**Exit/recovery:** M13 raises WEB_MIN; protected state persists and component refusal
reasons are accessible. Read failures render unavailable, never fake success.
**Handoff:** Full facet/action/component contracts to PUB-11, B-A1 port to its owner,
and combined persisted-route evidence to SND-17/19.

### SND-17 — Make Launch and mailbox progress usable on the Outreach tab

**Outcome:** Existing Launch/Sending/Sequence surfaces tell the CPL exactly what is
queued, prepared, Scheduled, live, pausing, failed or waiting on evidence.
**Base branch/PR:** I containing SND-16. **Depends on:** SND-06/07/09/15, PUB-11 integration and SEQ-DIFF.
**Tracking:** See the shared Linear ticket map. **Owned paths:** Leased Launch and Sending setup
components, loaders/view models/Server Actions, locale keys and web/E2E tests.

**Acceptance:** Implement screens A/B/E/F/H, keeping shipped sequence preview, History
and locked review row. Real Pause/Resume buttons stay on Launch; Resume sends also
appears on the halt banner; new-ready mailbox joins visibly. Edited Resume opens the
campaign-sequences diff before attestation, uses exact saved version and preserves
atomic command semantics. Distinguish released from confirmed sent, carry-over,
readback-pending controls, current window and named provider failures. No extra
per-candidate workflow, card, route or invented tooltip. Display unavailable evidence
honestly and no Triage fixture destination.

**Validation:** V-web, V-check, V-UI plus computer-use inspection under the QA lease:
keyboard/focus return, live-region progress, alert refusals, reduced motion, narrow/
wide layouts and reload/mutation failure paths. **Exit/recovery:** Signed screen states
map to persisted facts; frontend rollback cannot be treated as provider pause.
**Handoff:** SS-state checklist and browser evidence to 19.

### SND-18 — Show trustworthy mailbox health and Settings connection evidence

**Outcome:** CPLs can distinguish measured rates, unknown coverage, actual sending,
webhook lag and a missing capability on existing surfaces.
**Base branch/PR:** accepted SND-15/SND-16/PUB-11 integration `931947c018f27f0d46ed9e5c4a2d18d731db603b`
plus accepted SND-17 handoff `4f907848ac47575a14b92f635f4f3f10f81eb415`.
**Depends on:** SND-15; Settings/locale lease.
**Tracking:** See the shared Linear ticket map. **Owned paths:** Instantly Settings and mailbox
health presentation/reads, locale keys and web/E2E tests; no Crust card ownership.

**Acceptance:** Screens E/G and Outreach count/link portion of I use persisted
projections: released/sent/carried-over/over, ramp/allowance, seven-day/all-time rates,
tripping reason, webhook missing/disabled/lagging and global/Role unmatched counts.
Unknown complaint source or incomplete denominator is unavailable, not 0%. Preserve
connection identity/status ownership; unknown raw event counts are not complaint
measurement. Triage count/link enables only its real persisted destination; absent
consumer/UI explains pending work. Resume-sends uses the existing scoped command
and confirmation; no cap/ramp/window/threshold edit control is invented.

**Validation:** V-web, V-check, V-UI and computer-use accessibility/layout inspection;
real controls, percent text, reachable reasons, toggle state and generatedAt-based
time. **Exit/recovery:** Both empty and unavailable states survive reload; partial
provider coverage cannot show a confident healthy rate. **Handoff:** Health/Settings
state matrix and sanitized browser evidence to 19.

### SND-19 — Prove the integrated synthetic Outreach journey and recovery

**Outcome:** Publish, Enrichment and Sending operate together in local provider-free
QA with race, failure, accessibility and recovery evidence attached to the stack.
**Base branch/PR:** I containing SND-01–18. **Depends on:** Sibling integration including PUB-11 and SEQ-DIFF;
OWNER-A-ARCHIVE/B-A1 contracts where applicable. **Tracking:** See the shared Linear ticket map.

**Integrated foundation result (2026-09-10):** The production Roles-home
composition now obtains Contacted/In-sequence through the reviewed M13
`private.load_role_contact_counts` adapter, with activity failure isolated from
the A-owned dashboard read. `pnpm check:foundation` and Database CI now name the
owner-safe observation-concurrency executor explicitly. Their inherited
worker-foundation executor already runs the synchronized sequence-release suite,
including both orderings of contact invalidation versus release. Launch recovery
remains a separate destructive lane against an explicitly disposable alternate
local database; its guard correctly rejects the canonical `54322` database. The
nearby repository test is labelled as a mock-only projection seam. The composed
provider-free runtime now adds the actual-PostgreSQL production-port journey
described below, while the launch-recovery executor remains its own destructive
lane. External OWNER-A-ARCHIVE behavior, CE-GATE capability proof, SND-20 release
authority and Triage readiness remain open; local evidence does not substitute
for any of them.

**Production-route browser increment (2026-09-10):** Provider-free Chromium now
drives the persisted Outreach route through real protected per-Member Stop and
Resume Server Actions and verifies the resulting durable control intent. The
same narrow, reduced-motion case proves a persisted reply has no invented Triage
link, and a real mailbox-health halt renders Sending progress with its polite
live status while the default-off Resume-sends control remains focusable and
truthfully unavailable. Axe passes at 320px. Together with the checked-boundary
journey below, this closes the locally feasible SND-19 route/action proof. It
does not authorize provider activation, release, real sends or candidate use.
**Web launch-admission increment (2026-09-11):** A separate provider-free
Chromium lane now reopens only the web `SENDING_RELEASE_ENABLED=1` boundary,
drives Launch through the authenticated Role route and real Server Action, and
checks PostgreSQL for the campaign transition plus its IDs-only launch outbox
intent. All provider keys and provider-execution gates remain blank, while the
case asserts the one inactive provider-campaign intent row and no provider
effect, release batch, sequence enrollment or outbound message. Authenticated
web readiness exposes the resolved boolean and staging verifies it before and
after cutover. Production web forwarding remains an explicit external SND-20
release prerequisite, not evidence completed here.

**Owned paths:** Shared QA scenario contributions under lead lease, cross-project
synthetic fixtures and regression tests, current-behavior documentation updates.

**Checked boundary:** The provider-free production-port case uses one persisted
identity through protected Publish, injected fake enrichment, inactive Launch
preparation and the current-day authorization loader. The protected loader
returns a content-free `blocked` outcome because all required provider
capability evidence remains absent; the pure domain contract tests pin the
underlying refusal as `proof_unavailable`. It retains one replay-stable pending
current-day authorization intent, but creates no authorization control,
provider effect or confirmation. The case therefore asserts zero activation,
lead add, enrollment, enrollment-control and observation side effects.
Downstream webhook and control
recovery cases remain separate predecessor-contract proofs; they do not extend
this Campaign past the SND-20 gate.

**Acceptance:** Drive approval→Publish→reuse/paid-fake/miss→Launch→daily authorization→
release→observations→reply pending. Test publish/review conflict, suppression at each
boundary, late enrichment, duplicate fanout, invalidation during release, add ambiguity,
repeated controls, two Companies, mailbox join/unusable/reassign gate, stale-day
activation, seven-zero restart, delayed follow-ups, missed pages and missing Triage.
Validate archived Role behavior only with Owner A's real intent-producing command;
otherwise record the external scenario as blocked, never simulate it as shipped.
Check B-A1 counts, one-snapshot facets, privilege matrix, old/new schema compatibility,
retention and no PII in events/logs. Use actual browser interactions for affected
controls plus Playwright; reconcile UI→command→DB→fake-provider evidence.

**Validation:** All applicable V lanes in the shared runbook, under exclusive local
QA lease. **Exit/recovery:** No unresolved safety regression, green required CI and
explicit external/capability gaps; passing synthetic QA authorizes no send. Preserve
failure evidence and replay unfinished work rather than resetting away defects.
**Handoff:** Exact SHA, scenario results and remaining gates to 20 and Triage owner.

### SND-20 — Close provider capability evidence and authorize release separately

**Outcome:** An operator can assess exact capability evidence and explicitly approve
each bounded environment/pilot/send step, or keep that capability unavailable.
**Base branch/PR:** I containing SND-19. **Depends on:** Required authority and environment readiness;
TRIAGE-READY before candidate rollout. **Tracking:** See the shared Linear ticket map.
**Owned paths:** Evidence/runbook contributions through the execution lead; authorized
operator targets only. This plan-writing task performs none of these actions.

**Current checked SND-20A/B boundary:** The candidate contains durable, append-only and
default-empty capability-evidence, authorization and revocation ledgers and the
`sending-release:authority` operator CLI. The CLI connects through owner
`DIRECT_URL` and assumes the dedicated `NOLOGIN`/`NOINHERIT`
`provena_release_operator`; no operator login or credential is provisioned.
Authority binds the exact provider connection/account, workspace,
provider-credential SHA-256 digest and evidence digest, while the worker read is
content-free. Merge or migration creates no evidence or authorization, activates
no hosted gate, performs no paid call and sends no email.

SND-20B adds append-only worker-only effect admission before provider-mutating
Campaign activation, leads add/enrollment and individual lead Resume. The
workflows runtime derives the credential SHA-256 digest from its loaded provider
credential, never from an event or job input. The database transaction binds the
exact current authorization generation and unexpired evidence to the live
provider account connection, workspace and digest and fences the exact claimed
control owner and exact claimed provider effect. Campaign
create/update/configure, Pause/Stop, reads and reconciliation remain ungated.
Default composition is unavailable and fails closed before any of the three
provider mutations; no raw credential persists.
An exact definite retry of the same immutable provider effect revalidates the
current control and effect claims and replays its original admission without
creating fresh permission. Revocation blocks effects that were never admitted;
ambiguous effects remain on readback.
Typed provider `not_dispatched` after a leads-add attempt is terminal for that
immutable batch and effect. The worker removes its future obligations, preserves
the original-day debit, and requeues only memberships that remain eligible. A
strictly later authorized day can create exactly one lineage-linked successor,
whose new control and effect key require fresh SND-20B admission; suppression
winners remain blocked and retain their ordered stop work.

SND-20 controlled release is not complete. The checked implementation deploys
nothing, activates no provider credential or hosted gate, records no evidence or
authorization, authorizes no paid effect and sends no email. Hosted
deployment/configuration, observed provider acceptance, explicit authorization
and the bounded real staging send remain separately approved actions. A
committed revocation blocks future admissions; it does not immediately cancel
an effect already admitted or in flight.

**Acceptance:** Consume SND-01/03's prepared cases early when separately authorized;
do not postpone discovering a failed capability until final rollout. Prove all-email
counting, total-counter preservation/reset timezone, lower cap, carry-over, bounded
expiry without a worker, inclusive dates/DST/weekends, reopening unfinished positions,
stale controls, seven-zero restart and in-window resume. Establish complete actual
outbound version/step/body recovery and a supported complaint source, scoped stop/
resume continuation and threading. Reassign stays disabled without its separate proof.
Verify webhook/test-capture and explicit bounded pilot reply handling; a closed-window
exercise does not prove other capabilities. Operator-owned first send and first real
candidate each require their own recorded go. Triage durable acknowledgement/recovery
and persisted matched/Unmatched views precede candidate readiness.

**Validation:** Only the exact approved bounded procedures in the shared QA/runbook;
attach sanitized dated observed evidence, targets, cost/send limits and stop criteria.
**Exit/recovery:** Mark verified capabilities individually; failed proof keeps affected
activation/release closed, and a reduced promise requires owner acceptance. Stop via
durable intents plus observed provider readback; emergency provider-first pause follows
the authorized runbook. Preserve ledger/observations/ambiguous controls. **Handoff:**
Release decision and ongoing operator ownership; no blanket pass from model tests.

## Validation and QA

The command inventory below was verified at the merged SHA in the header.
`pnpm check` uses `pnpm build:test` and `pnpm build:workflows:test`, which call
`scripts/test/run-provider-free.ts` with the reviewed provider-free environment.
`pnpm test:integration` uses the provider-free workflow build. Playwright injects
`PROVIDER_FREE_TEST_OVERRIDES`, refuses server reuse and checks ports 3001, 3102,
3120 and 8288 are free before the suite; production web runs on 3100. The
isolated web launch-admission suite runs on 3102. Do not point a browser
test at an ordinary provider-configured dev server. No runtime test, reset,
provider call or new process was run while writing this plan.

| Label          | Verified command / required evidence                                                                                                                                                                                                             |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| V-domain       | `pnpm --filter @provena/domain test` (Vitest; target the new file for iteration)                                                                                                                                                                 |
| V-application  | `pnpm --filter @provena/application test`                                                                                                                                                                                                        |
| V-integrations | `pnpm --filter @provena/integrations test` (injected transport only)                                                                                                                                                                             |
| V-contracts    | `pnpm --filter @provena/contracts test`                                                                                                                                                                                                          |
| V-database     | `pnpm --filter @provena/database test`; `pnpm db:validate`; `pnpm db:generate:check`; allocated pgTAP via `pnpm db:test` under the local QA lease                                                                                                |
| V-workflows    | `pnpm --filter @provena/workflows test`; fake provider/clock and `InngestTestEngine`                                                                                                                                                             |
| V-web          | `pnpm --filter @provena/web test`                                                                                                                                                                                                                |
| V-check        | `pnpm check` before code handoff; does not substitute for browser/foundation checks                                                                                                                                                              |
| V-foundation   | `pnpm check:foundation` for database/background jobs; resets local Supabase, so verify target and serialize first                                                                                                                                |
| V-UI           | `pnpm test:e2e` plus computer-use browser inspection of affected states under the shared QA lease; no real providers or candidate data                                                                                                           |
| R-registry     | In every function/trigger registration ticket: exact served function IDs and trigger counts, bounded complete list retrieval and readiness/deployment count assertions; run V-workflows, V-foundation and V-check in that phase, not only SND-19 |
| V-docs         | `pnpm exec prettier docs/plans/sending/plan.md --write`; `git diff --check`; changed link/path/status validation                                                                                                                                 |

Use Node `24.19.0` and pnpm `11.24.0`. `pnpm local:setup` provisions local
application logins; `pnpm db:reset` alone is not equivalent. `pnpm local:health`
checks this before authenticated browser work. Follow
[cloud environment guidance](../../CODEX_CLOUD_ENVIRONMENT.md) on managed runtimes:
missing Docker is an environment blocker, never permission to use hosted data or
weaken topology checks. Record applicable CI and Database workflow results when
local execution is unavailable. Existing
regression evidence includes `supabase/tests/08_sending_infrastructure_readiness.test.sql`,
`11_sending_inbox_assignment.test.sql`, `23_instantly_provisioning.test.sql`,
`25_add_role_sending_mailbox.test.sql`, `26_sending_card_commands.test.sql`,
`27_sending_connection_summary.test.sql`, `36_sequence_link_inserts.test.sql`,
application/provider-effect/webhook tests,
Instantly request-shape/client/fixtures tests, workflow provisioning/reconcile tests,
`apps/web/e2e/outreach-sending.spec.ts` and campaign-copy conformance. Add assertions
to the allocated suites rather than duplicating inherited behavior with mirror tests.

Every ticket that registers a new worker or changes a trigger also owns the
matching **R-registry** update in the same PR: `apps/workflows/src/app/api/inngest/route.ts`
and its tests; `scripts/local/verify-workflow-runtime.ts`'s `expectedFunctions`,
`get-functions` retrieval limit/completeness and `function_count` readiness
assertion; and the corresponding exact function/count/trigger checks in
`.github/workflows/deploy-staging.yml` and `deploy-production.yml`. The checked
baseline has twenty functions; compute the new expected set from the actual
merged registry, including earlier Enrichment additions. Preserve every existing
consumer, failure function and trigger. Registration must fail tests when a
function is missing or duplicated; never loosen an equality check or postpone
it to SND-19. Lease these shared files to the introducing ticket's integrator;
changing their assertions is not permission to deploy or dispatch a workflow.

Every new table/function migration must carry default-deny RLS, schema/table/sequence/
function grants and owner/revoke matrix, fixed search paths, authorized-pair or worker
scope checks, FK/index/trigger behavior, typed database projection, retention/history
and backup classification. Every transaction test traces implicit FK and trigger
locks, not just explicit SELECT locks. Same-handle read tests must demonstrate a
concurrent mutation cannot produce mixed facets. Effect compatibility tests include
old provisioning and Enrichment calls, lease expiry and stale finalization.

For every user-facing ticket, Playwright and computer-use inspection cover both
wide and narrow viewports, keyboard traversal, disabled-reason access, modal focus
trap/return, live announcements/alerts, reduced motion and localization. Triage UI
is not inspected as a Sending implementation; missing dependency stays visible.
Computer-use and E2E evidence complement, rather than replace, transactional and
fake-provider failure/race tests. The shared QA runbook owns exact setup, fixture
creation, server ports, cleanup and artifact paths.

## Requirement and screen traceability

Ranges below are inclusive only within the named existing requirements; unused
97–99 are not invented. Cross-owned IDs are consumed, not amended by Sending.

| Requirement                                     | Tickets                    | Screen/evidence surface                                                  |
| ----------------------------------------------- | -------------------------- | ------------------------------------------------------------------------ |
| OUT-4, OUT-70, OUT-71, OUT-74, OUT-86, OUT-89   | 03, 05, 06, 07, 09, 17     | Screens A/B/F; Launch/join/failure/retry                                 |
| OUT-5, OUT-72, OUT-73, OUT-88, OUT-90; SRC-20   | 01, 04, 07, 08, 09, 15, 20 | B/E, daily accounting, window and cap proof                              |
| OUT-20, OUT-75, OUT-76, OUT-93; consumed OUT-32 | 02, 03, 06, 20             | Sequence preview/conformance, A/H; threading proof                       |
| OUT-77, OUT-78, OUT-95; consumed OUT-35         | 02, 07, 12, 17, 20         | A/H, re-tick diff dependency, exact historical attribution               |
| OUT-79, OUT-80, OUT-81                          | 03, 11, 12, 15, 18         | F/G; authenticated intake, unknown and incomplete evidence               |
| OUT-21, OUT-22, OUT-24, OUT-82, OUT-85, OUT-92  | 10, 13, 14, 19             | C/E/F; scoped controls, Company safety, archive dependency               |
| OUT-23; SRC-19                                  | 13, 16, 19                 | C; Enrichment-owned bounce result and replay receipts                    |
| OUT-26, OUT-27, OUT-84                          | 04, 13, 15, 16, 18, 20     | B/E/G; measured rates, halt, Resume sends                                |
| OUT-83, OUT-91                                  | 08, 12, 16, 19             | C, B-A1 contacted/runway, unavailable facet/coverage                     |
| OUT-87, OUT-96                                  | 11, 14, 15, 16, 18, 19     | C and Outreach I count/link only; Triage consumer/UI external            |
| OUT-94; consumed OUT-34                         | 08, 10, 16, 20             | C/D; sticky sender, immutable successor, disabled Reassign proof gate    |
| Screens accessibility contract, M1–M7           | 16, 17, 18, 19             | SS1–SS40 checklist in shared QA evidence; Triage actions remain excluded |

## Rollout, recovery and remaining gates

| Milestone                                     | Entry/exit                                                                              | Safe failure/recovery                                                                                                         |
| --------------------------------------------- | --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Models and proof preparation                  | 01–03 green; no migrations/provider calls                                               | Keep unsupported capability unavailable; revise only on recorded evidence.                                                    |
| Durable control/release foundation            | M1–M10 ordered; 04–09 tested; approved day protocol implemented against fakes           | No sending exposure while observation/safety consumers or capability proof are missing. Retain every unfinished effect/batch. |
| Safety, facts and persisted controls          | M11–M13 ordered; 10–18 integrated; old/new client compatibility and scoped holds tested | Deny new admission, durable pause/stop and reconcile current provider state; UI rollback alone cannot stop remote work.       |
| Synthetic integration                         | 19 proves full local chain; absent external integrations remain named                   | Fix failing invariants on the same durable evidence; never reset away the failure and call it resolved.                       |
| Authorized capability/pilot/candidate release | 20 records each required proof/approval, Triage dependency and operator ownership       | Fail closed; preserve physical-send history and cancellation liabilities; operator runbook governs emergency intervention.    |

Proof of cap/window/reset/reopening, complaint telemetry and exact outbound history
remains a release-capability gate, not a reason to block unrelated fake-backed
implementation. A capability failure requiring a product change returns to the
owner; it cannot be silently weakened in a ticket. Triage classifier/tab and Owner A
archive/B-A1 consumers are explicit external dependencies. Campaign-sequences' diff
before Resume must integrate before that user flow is accepted. Reassign proof is
independent and its disabled state is a valid intermediate implementation outcome.

Migrations are additive/forward-repaired where possible; do not delete durable
facts, address ownership, enrollment history, pending handoffs or ambiguous effects
as rollback. Check vocabulary rollback requires proving new values absent. Preserve
mixed-version compatibility at allocated floors. New current-state claims in AGENTS/
README follow actual landed behavior and distinguish checked code from hosted state.

## Validation evidence, handoff and completion

| Scope                             | Result                                                                                                                                                                                        | Evidence                                                                                                                                                                                                      |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Plan source inspection            | Complete against current main and the PR #386 candidate                                                                                                                                       | SHA/date in header; AGENTS, package scripts, provider-free runner/Playwright config, schema floors and relevant code/tests                                                                                    |
| Plan format/links/diff            | Local formatter, scoped diff check and all Markdown target links passed                                                                                                                       | `node node_modules/prettier/bin/prettier.cjs docs/plans/sending/plan.md --write`; `git diff --check -- docs/plans/sending/plan.md`. Initial pnpm wrapper attempted install and failed; no installation retry. |
| Current implementation evidence   | Current main `1998700e` and the integrated PR #386 candidate were inspected; the exact provider-free local matrix and interactive walkthrough passed before this documentation reconciliation | SND-01–16 are on main; SND-17–19 are present in the candidate and remain unmerged by this record; exact-head PR checks must rerun after the documentation-only commit                                         |
| Hosted/provider/candidate actions | Not performed or authorized by this plan                                                                                                                                                      | SND-20 controlled release requires separate recorded decisions                                                                                                                                                |

Before compaction or owner change, update execution-state with current ticket and
Linear/PR links, actual base branch/full SHA, integrated prerequisite heads, leased
paths/resources, migration reservation and compatibility floors, completed commands
and exact results, sanitized failure evidence, provider capability/approval status,
pending external contracts and the next bounded action. Preserve historical reports.
An incoming agent reads AGENTS, shared execution state, this ticket and its exact
architecture/requirements/screens sections, then verifies its base and resumes the
next action; it does not rerun paid proof or replay a provider mutation from memory.

| Date       | Change                                                                                                                                          | Next step                                                                                                                              |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-09-06 | Drafted twenty Sending tickets; refreshed against the then-current main, provider-free tooling, sequence link inserts and pgTAP37–50 allocation | Historical drafting record. Implementation subsequently advanced through M9 on main; use the current evidence table and shared ledger. |

Completion requires evidence for each ticket outcome, green applicable local and
remote checks, resolved required integration/capability gates, released shared leases,
current operational documentation and a recorded release decision where applicable.
Mark the plan Done only when those outcomes are met; otherwise retain the explicit
remaining ticket or capability state. Move lasting decisions into canonical contracts
and link the successor/archive record rather than letting this plan become a second
architecture specification.

## Linear ticket index

Finalized issue links from the [shared Linear map](../outreach/linear-map.json).
At current `origin/main` `1998700e`, SND-01–16 are on main. SND-17–19 are
present in the integrated PR #386 candidate but remain unmerged by this record;
SND-20's provider capability and release authority remain external. The index is
identity and scope metadata, not evidence of deployment or provider activation.

| Stable key | Linear issue                                                                                                                  | Phase title                                                                 |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| SND-01     | [PRO-122](https://linear.app/provena-os/issue/PRO-122/snd-01-make-daily-allowance-and-proof-obligations-executable)           | Make daily allowance and proof obligations executable                       |
| SND-02     | [PRO-123](https://linear.app/provena-os/issue/PRO-123/snd-02-serialize-the-same-reviewed-copy-the-cpl-previews)               | Serialize the same reviewed copy the CPL previews                           |
| SND-03     | [PRO-124](https://linear.app/provena-os/issue/PRO-124/snd-03-add-injected-provider-contracts-and-prepare-bounded-proof)       | Add injected provider contracts and prepare bounded proof capture           |
| SND-04     | [PRO-125](https://linear.app/provena-os/issue/PRO-125/snd-04-store-canonical-mailbox-day-policy-and-evidence-m8)              | Store canonical mailbox-day policy and evidence (M8)                        |
| SND-05     | [PRO-126](https://linear.app/provena-os/issue/PRO-126/snd-05-persist-ordered-campaign-controls-and-compatible-fenced-effects) | Persist ordered campaign controls and compatible fenced effects (M9)        |
| SND-06     | [PRO-127](https://linear.app/provena-os/issue/PRO-127/snd-06-recover-launch-and-ready-mailbox-join-without-pushing-leads)     | Recover Launch and ready-mailbox join without pushing leads                 |
| SND-07     | [PRO-128](https://linear.app/provena-os/issue/PRO-128/snd-07-gate-every-activation-on-todays-verified-allowance-and-controls) | Gate every activation on today's verified allowance and controls            |
| SND-08     | [PRO-129](https://linear.app/provena-os/issue/PRO-129/snd-08-freeze-release-decisions-address-ownership-and-debits)           | Freeze release decisions, address ownership and debits atomically (M10)     |
| SND-09     | [PRO-130](https://linear.app/provena-os/issue/PRO-130/snd-09-release-and-recover-every-lead-batch-through-one-worker)         | Release and recover every lead batch through one worker                     |
| SND-10     | [PRO-131](https://linear.app/provena-os/issue/PRO-131/snd-10-converge-company-suppression-and-repeated-scoped-lead-controls)  | Converge Company suppression and repeated scoped lead controls (M11)        |
| SND-11     | [PRO-132](https://linear.app/provena-os/issue/PRO-132/snd-11-persist-authenticated-webhook-intake-and-fenced-observation)     | Persist authenticated webhook intake and fenced observation contracts (M12) |
| SND-12     | [PRO-133](https://linear.app/provena-os/issue/PRO-133/snd-12-record-actual-sends-and-recover-exact-historical-attribution)    | Record actual sends and recover exact historical attribution                |
| SND-13     | [PRO-134](https://linear.app/provena-os/issue/PRO-134/snd-13-apply-hard-bounces-and-supported-complaint-facts-safely)         | Apply hard bounces and supported complaint facts safely                     |
| SND-14     | [PRO-135](https://linear.app/provena-os/issue/PRO-135/snd-14-capture-matched-and-unmatched-replies-with-pending-triage)       | Capture matched and unmatched replies with pending Triage handoffs          |
| SND-15     | [PRO-136](https://linear.app/provena-os/issue/PRO-136/snd-15-reconcile-complete-history-fairly-through-outages)               | Reconcile complete history fairly through outages                           |
| SND-16     | [PRO-137](https://linear.app/provena-os/issue/PRO-137/snd-16-deliver-protected-member-controls-and-complete-sending-facets)   | Deliver protected Member controls and complete Sending facets (M13)         |
| SND-17     | [PRO-138](https://linear.app/provena-os/issue/PRO-138/snd-17-make-launch-and-mailbox-progress-usable-on-the-outreach-tab)     | Make Launch and mailbox progress usable on the Outreach tab                 |
| SND-18     | [PRO-139](https://linear.app/provena-os/issue/PRO-139/snd-18-show-trustworthy-mailbox-health-and-settings-connection)         | Show trustworthy mailbox health and Settings connection evidence            |
| SND-19     | [PRO-140](https://linear.app/provena-os/issue/PRO-140/snd-19-prove-the-integrated-synthetic-outreach-journey-and-recovery)    | Prove the integrated synthetic Outreach journey and recovery                |
| SND-20     | [PRO-141](https://linear.app/provena-os/issue/PRO-141/snd-20-close-provider-capability-evidence-and-authorize-release)        | Close provider capability evidence and authorize release separately         |

## Members ordering implementation clarification — 2026-09-07

[The shared ordering contract](../outreach/member-ordering.md) assigns the
existing protected base-reader extensions to PUB-07/M6 and CE-07/M7; SND-16/M13
preserves the composed result. Each database owner sorts before pagination and
retains M2 authorization/snapshot/summary regressions. PUB-09/PUB-11 consume that
order without client re-sorting or unbounded all-Member hydration. This preserves
signed D16 and the thirteen-migration merge order.
