# Scoped automatic Sending acceptance

| Field                    | Value                                                                                                     |
| ------------------------ | --------------------------------------------------------------------------------------------------------- |
| Status                   | `Active` — local continuation applied; next-window activation and remaining checks pending                |
| Owner                    | Sending engineering; integration and operational rollout owned by the root QA session                     |
| Tracking                 | [Sending QA PR #542](https://github.com/provena-eng/provena-os/pull/542)                                  |
| Target                   | One existing Role's normal CPL sending journey with explicit bounded authority                            |
| Target branch            | `feat/sending-staging-acceptance`; current main integrated                                                |
| Verified repository base | `aa53fe7d`                                                                                                |
| Last verified            | `2026-09-22`                                                                                              |
| Review cadence           | Before implementation, after integrating the updated PR #514/#516 ancestry, and before runtime activation |

## Outcome

Support an explicitly authorized, automatic shipping-worker exercise on the
user-selected existing campaign: one selected mailbox, up to three frozen
members, and the final approved three-step sequence. The user edits the existing
sequence to day offsets 0/1/2 through the UI and removes its manually duplicated
closing. Do not substitute a clone, edit copy on the user's behalf, or bypass
client review.

The maximum authorized lifetime liability is nine sequence emails. This bounds authorized work, not arbitrary provider behavior, and is not a
delivery target: replies, suppression, Pause and other ordinary
safety gates still cancel remaining work. The CPL should not need to watch a
terminal or manually reopen each day. Normal durable workers perform bounded
daily authorization, reconciliation and shutdown. Engineering observes the
acceptance evidence; that observation is not the control that makes sending
safe.

This introduces a distinct production-supported scoped policy. It does not
assert that the broader provider capability suite passed. This document itself
grants no authority and changes no runtime, provider state or database row.

## September 22 local continuation checkpoint

Controlled local scope has now produced real delivery and a completed TRI-17
ambiguous-response drill; [the local acceptance record](local-instantly-acceptance.md)
holds the exact evidence and remaining checks. The September 19 observations
below remain historical and do not describe the current local runtime. This does
not establish hosted activation or general provider capability evidence.

The ordinary Resume initially hit the immutable grant's generation fence.
Additive migration `20260921130000` passed isolated validation, was applied locally
and allowed the fresh UI Resume to append generation 5 after human Pause 4 from
the original generation 3. Provider reactivation awaits the next approved window.
The migration keeps the original grant and appends a generation-successor
receipt only inside the
existing active-Member, current-version/CAS-checked human Resume transaction.
Continuation requires the exact preceding human Pause, its confirmed current
provider readback receipt, unchanged acknowledged copy and members, verified
mailbox/connection identity, unexpired authority and no unresolved dispatch.
Worker/runtime roles cannot call the continuation helpers or insert successor receipts.

The original copy version, recipient/contact set, day windows, final expiry and
lifetime ceiling remain fixed. Existing day counters, admissions, release history
and provider effects are retained; continuation allocates no new liability. The
latest recorded generation becomes the only positive-dispatch generation, while
historical reconciliation and negative controls retain their existing paths.
Grant revocation and calendar restoration use the same grant lock; the reviewed
lock-order correction acquires that lock before the policy lock and refreshes
the database clock after waiting. Two genuine competing-transaction schedules
verified concurrent Resume and expiry restoration. The original grant, member,
ledger and enrollment snapshots remained unchanged across the local UI command.
The exact source and receipt evidence is in the local acceptance record.

## September 19 evidence and gaps

- The ordinary policy requires exact equality with seven capabilities in
  [`20260913160100_sending_release_capability_authority.sql`](../../supabase/migrations/20260913160100_sending_release_capability_authority.sql).
  Credential-bound reads and fenced effect admission enforce it independently
  of environment flags. The deployed operator has no supported narrower sending mode. The separate implementation has passed focused and disposable PostgreSQL checks; integrated recovery, CI and hosted acceptance remain open.
- The older live-local acceptance ledger is provider-inert: its
  [`mark_local_outreach_acceptance_effect_calling`](../../supabase/migrations/20260910120000_activate_local_outreach_acceptance_ledger.sql)
  refuses `operation_not_bound`. It is not an alternate execution authority.
- Private September 18 preflight found the selected mailbox passes the stored
  96-hour warm-up / health-70 operands. Three members have verified email and no
  first send; the Role also contains unrelated suppressed and LinkedIn-only
  members. A second mailbox has pending provider work. None of those additional
  subjects belongs to this acceptance scope.
- The existing campaign is already locally launched on an earlier reviewed
  version. This is a pause/edit/review/resume journey, not a fresh-launch fixture.
  Reconcile its existing provider rows, transitions and effects before granting
  new work; never relaunch or reset it to manufacture a fresh state.
- Operator readiness was HTTP200 at 05:52:30 UTC: provider execution and sending
  release disabled, inactive-campaign gate enabled, schema `20260915090000`.
  Operator source `b2784d60` predates the current repairs. A source/migration
  upgrade and fresh checks are required before implementation acceptance.
- Prior live delivery/reply/stop and provider-free shipping-worker evidence can
  be reused at their recorded scope. They do not prove this campaign's shipping
  execution or establish the missing general capability proofs.

Exact account addresses, subject IDs, provider responses and final copy remain
in private evidence, not this committed plan. The private preflight is
`/private/tmp/provena-warp-live-preflight-20260918/warp-test-preflight.md`.
Its values are dated observations, not a reusable grant.

### Staging target is separate from the historical local campaign

The observations above concern the September 18 local QA operator. Read-only
staging inspection on September 19 found a different existing Role with one
ready mailbox and three email-eligible members, an unlaunched campaign, and
Sending disabled. The user has now selected this existing staging campaign.
The exact private binding is recorded in operator evidence; controlled recipient
scope, final copy and grant activation remain pending. Do not transfer the
historical local scope or authority to staging.

GitHub main has since advanced to `aa53fe7d` through Triage PR #538. Its concurrency
coverage is integrated into this task worktree.
The other session owns merging Triage PRs.

## Scope and invariant contract

The reviewed policy identifier is `scoped_acceptance_v1`; its exact API/schema
shape remains subject to implementation verification. It is separate from the existing
general authority and has no fallback from general-policy failure.

A protected operator approval must freeze:

- Exact Role/campaign, selected inbox and normalized sender; connection,
  workspace and credential digest; application and observed provider identities.
- Up to three exact memberships, contacts and verified addresses. Bind resulting
  enrollments and unique provider lead IDs without treating incomplete or
  conflicting enumeration as successful adoption.
- Final saved copy/version, exactly three allowed steps and serialized payload
  hash. Minting while paused records pending client review and permits no
  positive dispatch. Ordinary Resume must then attest that exact version.
  No edits or new recipients under an existing grant.
- A finite calendar of policy days and absolute opening/closing instants,
  timezone, all-email daily allowance, final expiry and lifetime ceiling of nine.
- Approval provenance, generation, permitted operations, revocation and durable
  effect receipts. Workers may consume grants but cannot mint them.

Keep every ordinary non-capability gate: current review, eligible verified
recipient, mailbox/connection health, lifecycle, holds, suppression, known
provider outcomes, complete counts, exact schedule, and owner/effect fencing.
Freeze scope by identifiers and validate current facts; a copied address or an
old readiness result is not sufficient.

Reserve the complete three-step liability once for each frozen member at grant approval,
within the grant-wide ceiling. Reuse existing ledgers and future obligations
where possible; define a single durable association to the grant rather than
creating a competing send counter. Renewal, duplicate delivery, reconciliation
and retries cannot mint new liability. Ambiguous operations retain their debit;
confirmed sends reduce outstanding obligations, not the lifetime ceiling.

**Excluded:** additional recipients, mailbox reassignment, sequence changes
under an existing grant, individual lead resume, automatic extensions, account-
wide provider cap changes, a general candidate rollout, and deep Triage QA.
Existing reply intake, storage, stop and handoff remain in scope.

## Automatic operation and its limits

1. Before any forward work, establish exact inactive provider state and complete
   membership/history for the owned campaign. Freeze prior history and reject
   unexplained existing recipients, sends or effects. Refuse ambiguity rather
   than recreating the campaign or clearing its history.
2. Ordinary shipping workers use the grant to authorize each listed day. Before
   reopening, reload review, health, suppression, history, outstanding liability
   and current grant state. Renew only within the frozen calendar and overall
   expiry; a missed day is not permission to append another day.
3. Use the existing serialized pause/configure/readback/activate machinery and
   ordinary serializers. A day authorization is fresh execution permission,
   not evidence that all seven provider capabilities were verified.
4. Persist end-of-window, final-expiry, revocation and failure pause obligations.
   A separate durable recovery sweep must discover overdue obligations without
   relying on the original worker surviving. Stop paths remain available after
   positive authority expires and do not require a healthy full-history read.
5. Finish only after provider pause/stop confirmation and reconciled retained
   liabilities, or surface an explicit unresolved state. A retryable read failure
   must not produce a duplicate mutation or a false success.

Expiry prevents **new local dispatch**. It does not recall accepted mail or
itself stop an already-active remote campaign. Provider-owned follow-ups do not
cross application admission separately. Require strict provider cap/window
readback, but do not label their unproved unattended behavior a guarantee.
Automatic shutdown has a real failure boundary if both runtime and recovery are
unavailable. Its recovery interval, detection and escalation must be defined and
tested before enabling this policy.

An ambiguous activation may complete remotely after a later pause. Retain the
original effect and liability, quarantine subsequent forward controls, and
report unresolved remote ordering. GET/pause/GET alone cannot prove safety in
that case. Do not claim a process restart, grant revocation or local timeout
cancels an in-flight remote request.

## Implementation dependency map

Implement the invariant as one coherent schema/application/workflow change;
do not ship a permissive schema or flag ahead of its consumers.

| Surface                     | Existing enforcement to retain                                                                                                                                                                                                                                  | Minimum change                                                                                                                                                                                                                                                                     |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SQL authority               | `current_sending_release_authority`, `admit_sending_release_effect`; original seven-capability constraint                                                                                                                                                       | Forward migration for separate scoped approval/revocation, strict current-authority projection and effect receipts; serialize revocation/admission and refresh DB time after locks; refuse fresh dispatch on expired authority even when a historical receipt exists.              |
| SQL scope and accounting    | `launch_campaign`, `release_members`, `recheck_release_before_send`, day ledger and control claims                                                                                                                                                              | Constrain the existing campaign's mailbox fan-out and release selection to the grant; preserve unrelated pending work; attach full lifetime liability once; bind unique observed external identities. Final-boundary rejection alone must not consume or queue unrelated subjects. |
| Day authority               | [`day-authorization.ts`](../../packages/domain/src/sending/day-authorization.ts), [`sending-day-authorization.ts`](../../packages/application/src/sending-day-authorization.ts), protected authorized-candidate loader                                          | Typed distinction between general evidence and scoped permission; preserve all shared non-capability checks; automatic per-day authorization limited to the fixed grant calendar.                                                                                                  |
| Effect and repository ports | [`sending-release-effect-admission.ts`](../../packages/application/src/sending-release-effect-admission.ts), [`ordered-leads-add.ts`](../../packages/application/src/sending/ordered-leads-add.ts), day/release repositories                                    | Carry authority provenance without synthetic capabilities; preserve dispatch-boundary suppression/Pause/window checks, admission fences and no-repeat reconciliation. Enforce scope on create/update/configure as well as activate/add.                                            |
| Production composition      | [`sending-release-admission.ts`](../../apps/workflows/src/lib/sending-release-admission.ts), [`sending-day-release-authority.ts`](../../apps/workflows/src/lib/sending-day-release-authority.ts), infrastructure/day-control factories and Inngest registration | Explicit trusted policy selection, defaulting to the unchanged general policy; existing release and provider gates remain necessary. UI/events cannot choose an easier policy. No private permissive port.                                                                         |
| Durable shutdown            | Existing ordered pause/stop, day-control recovery and scheduler                                                                                                                                                                                                 | Add or extend protected stop obligations and their recovery consumer for day close, expiry and revocation; claim/fence them, retain failures, and expose pending confirmation. Prove independent recovery rather than relying on an ephemeral QA owner.                            |
| UI and operations           | Existing Pause/edit/review/Resume and progress projection                                                                                                                                                                                                       | Allow the user to reach the safe edit state without opening positive sends; show scoped readiness/limits and unresolved provider state. Protected approval/revocation tool is engineering-owned initially; normal daily operation remains automatic.                               |
| Deployment                  | Compatibility floors, migration inventory, runtime readiness                                                                                                                                                                                                    | Integrate current #514/#516 ancestry first; migrate under reviewed compatibility rules, deploy gates closed, validate actual bindings, then enable only the approved scope.                                                                                                        |

## Delivery and ownership

| ID  | Outcome                                                                                   | Branch / actual base                                                                                               | Dependencies                                                            | Status                     |
| --- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------- | -------------------------- |
| P1  | Reviewed scoped policy, shipping implementation, durable recovery and regression coverage | `feat/sending-staging-acceptance` on `aa53fe7d`; preserved September 18 work from `feat/scoped-sending-acceptance` | Policy decisions below; reviewed #514/#516 integration                  | In progress; no activation |
| P2  | Existing-campaign UI acceptance through the deployed shipping composition                 | Same branch/resulting reviewed commit; exact SHA recorded when available                                           | P1 green locally and in CI; reviewed operator upgrade and private grant | Not started                |

The root integration owner serializes metadata/migration inventory changes,
operator upgrades and provider access. Source development and disposable tests
must not mutate the current operator, its pending work, retained QA packets or
another session's provider activity. This plan authorizes no reset, migration,
restart, flag change, provider call or grant creation.

## Acceptance and validation

- [ ] General missing-evidence behavior still refuses; scoped authority cannot
      be represented as an old all-seven evidence row or selected by an event.
- [ ] Exact mailbox and member selection excludes the other mailbox and all
      three unrelated existing memberships; wrong contact, copy, credential,
      date or provider identity refuses before transport.
- [ ] Nine whole-lifetime obligations cannot grow through day renewal, retry,
      replay, worker restart or an ambiguous add. Reply/suppression/Pause stop
      future work without refunding unknown sends.
- [x] Isolated real PostgreSQL tests prove post-lock expiry, revocation races,
      stale effect fencing and closed admission replay; provider calls are fake.
- [x] Complete inventory and conflicting/partial listing tests guard activation
      and adoption; scope remains enforced during configuration/copy operations.
- [ ] Fake-clock workflow tests traverse all authorized days automatically,
      refuse extra days, recover a killed worker's shutdown obligation, and
      retain late-activation/pause uncertainty without claiming completion.
- [ ] Actual CPL Pause/edit/review/Resume actions and real shipping composition
      work against protected stores with fake transport before any live run.
- [ ] Exact-head `pnpm check`, Application CI and Database CI pass. Existing
      maintained webhook/reply/suppression tests continue to pass.
- [ ] After separately reviewed deployment/grant activation, actual scoped
      receipts/progress/replies establish the normal journey with no unrelated
      send and no duplicate. No private runner substitutes for shipping workers.

The unchecked acceptance items remain **open**. Disposable database and protected-store integration evidence below establish their recorded scope; they do not establish hosted or live acceptance. No long DST/weekend,
seven-idle-day or large-load experiment is added as a first-release acceptance
gate. Day 0/1/2 offsets are earliest sequence timing; allowed weekdays/windows
may delay delivery. Do not promise three consecutive calendar-day deliveries.

## Decisions and remaining activation inputs

| Decision                | Proposed minimum / unresolved point                                                                                                                                                                                                                    | Owner / needed by                         |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------- |
| Policy assurance        | Reviewed for default-off implementation. Preserve general-policy requirements and document provider guarantees still unverified; implementation review does not activate a grant.                                                                      | Product/release owner; P1 contract review |
| Calendar and allowance  | Freeze explicit timezone, allowed dates/windows, daily all-email allowance and final expiry. Reuse applicable stored policy rather than inventing test timing; determine whether the allowed calendar accommodates all three steps without extensions. | Sending owner; before private grant       |
| Automatic shutdown      | A separate five-minute recovery sweep is the implementation target, not a hard outage deadline. Verify durable recovery and unresolved-state reporting before activation.                                                                              | Workflow/operations owner; P1 acceptance  |
| Existing launched state | Confirm the supported safe Pause/edit/review/Resume path while global release is closed, and exact disposition of pre-existing transitions. Preserve unrelated rows rather than resetting them.                                                        | Application/database owner; before P2     |
| Revocation/UI           | Decide the smallest protected engineering approval/revocation interface and truthful operator/CPL status; daily renewal must require no routine manual approval.                                                                                       | Sending owner; P1                         |

## Rollout, recovery and documentation

Integrate the current reviewed source first. Retain a verified backup and rehearse
compatible migrations before updating the operator. Start with both positive-send
gates closed and reconcile existing work. The user pauses and saves final copy;
the operator then freezes that exact private scope with client review pending.
The user attests the version through the ordinary Resume dialog. A pending
review grant permits no positive dispatch. Enabling
runtime gates must not unlock any other campaign through this new policy.

On failure, revoke forward authority and retain ordinary pause/stop recovery.
Do not disable the only cleanup consumer, drop grant/effect history, restore a
stale backup over accepted provider work, or promise that rollback recalls mail.
Record confirmed provider state and unresolved liabilities before declaring the
scope closed.

On implementation, update current-boundary README/AGENTS, the Sending contract,
Supabase implementation/privileges, deployment compatibility and operations
runbook through their canonical owners. A reviewed policy decision belongs in
the lasting architecture/requirements documents; this plan is temporary
coordination. Mark it Done only after acceptance evidence and operational
ownership are recorded, or Superseded with a successor link.

## Progress

- 2026-09-18: drafted against the recorded branch base and private read-only
  preflight. No production code, SQL, gates or provider state changed. Next:
  review policy/control boundaries and refresh the integration base.

- 2026-09-18: independent policy review accepted default-off implementation.
  Integrated Pause repair through `393a4721`; scoped SQL, application, workflow
  and operator-tool changes are in progress. No hosted scoped migration, grant, provider
  action or runtime activation has occurred. Integrated SQL, workflow and CI
  acceptance remain open. The earlier QA sender is released to the Triage session;
  current work uses isolated databases and fake providers.

### September 19 integration restart

The September 18 work was preserved and integrated into a fresh worktree on
`4a33c699`, including merged Sourcing handlers and the newer Triage schema.
The draft migration is now forward revision `20260920010000`; the old
`20260918063000` draft was never a deployment boundary. Shared runtime and
hosted registry checks retain all current workers and add scoped stop recovery.
The implementation is still under integrated verification. Prior focused tests
are evidence for their recorded sources, not this combined revision.

The next operational boundary is [the staging runbook](scoped-sending-staging.md):
source compatibility, backup and restore proof, retirement of old worker
invocations, coordinated app cutover, then separately bounded live acceptance.
TRI-17 and the three-recipient Sending journey need their own observed results.

### September 19 verified source and release preparation

The scoped migration SHA-256
`d970dfbfae4beb26e8664c03bc0d7d70ddf6ce7f16b0d39cbc294a42c8f9075f`
passed all 105 PostgreSQL suites (5,322 assertions) and three real competing
transaction schedules. The 74 scoped assertions include fresh admission after a
known-unsent attempt, acknowledged day copy, and ordinary Pause superseding both
untouched and ambiguous cleanup. Canonical runtime role memberships were restored.

The maintained shipping integration, using protected repositories under the
non-superuser worker role and fake provider HTTP, passed reviewed Resume, inactive
creation, one current day's configuration/activation, one selected member release,
revocation and lost-Pause-response recovery after the actual 120-second lease.
It observed one create, one add and one Pause, with excluded mailbox/member state
unchanged and no general capability evidence minted. This is one authorized day,
not an elapsed three-day traversal, browser acceptance or real delivery.

The staged backup tooling separately passed a synthetic full-archive restoration:
169 source migrations to 211 target migrations, exact source table/security
inventory, preserved Auth/Storage digests, and retained object bytes. The restore
container had no network and was removed after verification. Encryption and
wrong-key refusal were tested using temporary synthetic keys. These results are
not an operator key, hosted snapshot or retained staging restore proof.

Private evidence lives under this worktree's ignored `test-results/`: the database
validation summary, `scoped-shipping-acceptance-final.json`, and
`synthetic-staging-restore-evidence.json`. `pnpm check` passed with 10,352 package tests and 1,380 script tests,
including both application builds. Publication and current-head CI remain
pending; no Triage PR has been merged by this session.
