# LinkedIn delivery

Positive LinkedIn delivery imports one admitted lead into a prepared HeyReach
stage's lead list, starts that stage's campaign once, and reads the result
back. Three
independent locks keep it dark: the workflows gate, operator-recorded
authority, and capability evidence for the provider facts each grant needs. No
capability evidence proves those facts yet, so no positive effect can be
admitted.

Authority, budgets and refunds are in
[linkedin-delivery-authority.md](linkedin-delivery-authority.md). Participation
and effect subjects are in
[linkedin-delivery-ledger.md](linkedin-delivery-ledger.md). Negative controls
are in [linkedin-remote-controls.md](linkedin-remote-controls.md).

## Components

| Layer                    | File                                                                |
| ------------------------ | ------------------------------------------------------------------- |
| Ports and codes          | `packages/application/src/linkedin-delivery-ports.ts`               |
| Processors               | `packages/application/src/linkedin-delivery.ts`                     |
| Provider composition     | `apps/workflows/src/lib/heyreach-delivery.ts`                       |
| Delivery worker          | `apps/workflows/src/inngest/deliver-linkedin-actions.ts`            |
| Observation worker       | `apps/workflows/src/inngest/observe-linkedin-delivery.ts`           |
| Dispatch and observation | `supabase/migrations/20261127081600_linkedin_delivery_dispatch.sql` |

## Delivery flow

1. `deliver-linkedin-actions-v1` runs every minute with zero retries,
   concurrency one and a throttle. With the gate off it returns `disabled`
   before touching the store, so nothing is claimed and no budget is spent.
2. `private.claim_linkedin_delivery_slots` claims at most five slots, only
   inside the send window and only for senders with a current grant whose
   authority lock is free. It takes the sha256 of the worker's HeyReach key: a
   Company whose grant evidence is bound to another key gets no dispatch and no
   reservation. Its order is described under "Fair scheduling". Each import is
   written to `app.linkedin_delivery_dispatches` with its spent budget
   reservation before the claim returns.
3. `private.admit_linkedin_delivery_effect` records which grant generation
   admits the claim. It refuses without authority and defers outside the
   window or during a provider cooldown.
4. `private.mark_linkedin_delivery_dispatching` reruns authority, activation,
   pause, Stop, inbound, suppression, contact policy, incident, sender health,
   the prepared stage and the credential binding. It then records
   sticky possible dispatch on the ledger subject. HTTP starts only after it
   commits.
5. One `addLead` or `startCampaign` runs as a claimed provider effect outside
   every transaction, with a 20 second call deadline. `addLead` calls
   `list/AddLeadsToListV2` on the stage's own list: HeyReach answers
   `AddLeadsToCampaignV2` on a `DRAFT` campaign with HTTP 400 and enrolls list
   leads only at Start. The lead carries the person's current last name:
   HeyReach skips a lead without one. An answer that neither added nor updated
   the lead is a definite rejection (`heyreach_import_not_added`); HeyReach
   returns that when it skips a lead, for example one held by another
   campaign.
6. `private.record_linkedin_delivery_result` records the outcome under the
   claim fence. An ambiguous result settles `unknown` and is never retried. A
   429 cools the workspace gate and requeues. Five definite rejections need an
   operator. A definite non-retryable rejection goes to an operator at once and
   refunds its reservation, since nothing reached LinkedIn.
7. A lapsed claim before the mark returns to the queue. A lapsed mark becomes
   `unknown`.

Resume makes no HeyReach call. Any stage whose `pause_campaign` execution was
closed by a Resume after it possibly dispatched a Pause is refused with
`provider_campaign_paused` at claim and at the mark. No restart path exists, so
the refusal holds. A pause that never reached HeyReach, such as a pause of a
draft, holds nothing after Resume.

The claim JSON carries a first name only when the frozen enrollment inputs
hold one, and the person's current last name only when it is not blank.
Without either the processor settles the import `operator_required` with
`spec_unbuildable` before the mark, and the reservation is refunded.

After an acknowledged import the processor reads the stage's list. One lead
with the frozen profile and first name records `list_membership`, which sets
`list_observed_at` on the import's effect member and admits the Start. Campaign
membership, with HeyReach's lead and member ids, is observed only after the
Start, by the observation sweep. An import not yet seen on the list stays
`acknowledged` and holds the Start.

Before a Start the processor reads the campaign and refuses unless it is
`DRAFT` with matched settings and schedule. This check lives in
`packages/application/src/linkedin-delivery.ts`; the database records the
campaign readback status but does not require `DRAFT`.

## Fair scheduling

`private.linkedin_delivery_scope_refusal` checks every head before anything is
reserved. It has no runtime grant. It returns the first failing code in this
order:

1. Authority (`authority_missing`, `authority_expired`, `authority_revoked`,
   `scope_mismatch`, `capability_unproven`).
2. `activation_disabled`.
3. `role_paused` for an open pause, or a paused or archived Role or campaign.
4. `provider_campaign_paused`.
5. `sender_incident_open`, then `sender_unhealthy`, then `stage_not_prepared`.
6. `enrollment_stopped` for a Stop, a closed enrollment or an action not ready.
7. `inbound_received` for unsettled inbound or a replied candidacy.
8. `person_suppressed`, then `contact_policy`.
9. `possible_dispatch_elsewhere` for the same profile on another Role.

Stage-level fences are decided once per stage, and the scans exclude stages
they refuse, stopped heads (`private.linkedin_delivery_head_stopped`) and heads
whose import subject can never be dispatched again
(`private.linkedin_import_is_reofferable`). The full recipient fences, which
include the contact-policy check, run per head in FIFO order and stop at the
first head served. A head they refuse is passed over for fifteen minutes
through `linkedin_enrollment_actions.delivery_skipped_until` and
`delivery_skip_code`, so refused heads never fill a scan window and nothing is
reserved for them. Per sender the claim then takes:

| Order | Source                       | Bound                                |
| ----- | ---------------------------- | ------------------------------------ |
| 1     | Due requeued dispatches      | 50 not in cooldown, messages first   |
| 2     | Post-acceptance messages     | 50 eligible, by eligibility          |
| 3     | One Start per prepared stage | Every candidate stage                |
| 4     | New invitations              | 50 Roles, 25 eligible heads per turn |

A requeued dispatch that now fails a fence is settled `refused` and refunded.
Invitation Roles are those whose stage passes the stage-level fences, ordered
by `app.linkedin_role_delivery_cursors`, never-served first, ties by Role id,
and the first 50 in that order join the rotation. Each turn serves the
Role's oldest eligible head in strict FIFO order. A Role with nothing
claimable leaves the rotation for the run. Its cursor moves only when it is
served.

A Start covers every lead whose import may be in the provider campaign
(`private.linkedin_start_scope`). Starting contacts all of them, so every one
must pass the same per-recipient fence an import applies to its own lead
(`private.linkedin_delivery_recipient_refusal`): an open enrollment with no
Stop or held action, no unsettled inbound or replied candidacy, no person or
LinkedIn URL suppression, no contact-policy conflict and no possible dispatch
on another Role. The claim writes no Start dispatch while any lead fails it
(`private.linkedin_delivery_recipients_held`, which stops at the first
failure), and the mark refuses one with `recipient_held`. The claim also ensures the Start subject and requires
`private.linkedin_positive_effect_is_current` before writing the dispatch.
A held or refused Start records its content-free reason in
`linkedin_campaign_stages.delivery_start_blocked_reason`, with one
`linkedin.delivery_start_blocked` audit event per new reason. Writing a Start
dispatch clears it. A Start refused before its mark is re-scoped on a later
run.

The mark and the reclaim of a requeued Start refuse it with
`subject_unresolved` when its frozen scope is no longer exactly
`private.linkedin_start_scope`, and refuse it with `recipient_held` when any
lead in that current scope fails the recipient fence. The mark locks every
enrollment in the current scope, in id order, before deciding.

`private.linkedin_delivery_scope_holds` runs that fence over a whole scope in
one pass per check: Stop, held action and closed enrollment first, then
inbound and replies, then suppressions, then contact policy through
`private.outreach_conflict_reasons` (the set form; email release reads all its
candidates through it in one call, and the per-person
`private.outreach_conflict_reason` used by LinkedIn candidate admission reads
it for one person), then possible
dispatch on another Role. When the costlier checks (suppression, contact
policy, possible dispatch elsewhere) held a Start, the claim records that code
in `delivery_start_held_code` and trusts it for fifteen minutes instead of
re-running those checks every run. The cheap checks and the stage fences run
every run, and the mark always runs the full fence.

A Start whose dispatch already carries possible dispatch, but whose every
attempt ended in a definite non-application (a 429 or a retryable rejection),
has a frozen subject. A condition that can clear (authority or grant lapse, a
key mismatch, an open pause, a disabled activation, an incident, sender
health, preparation, a cooldown) keeps it queued for five minutes at the
reclaim, the admission and the mark (`fence_held` at the doors) and records
the code on the stage; reclaiming it again clears the code. A condition that
cannot clear refuses it for good and records that code with one audit event:
`provider_campaign_paused` when a Resume left the campaign paused at HeyReach
(Resume restarts nothing and no restart is proven), `activation_superseded`
when the Role was enabled again under a newer activation, and
`recipient_held` when a lead in its frozen scope fails the recipient fence. Any recipient-level hold is terminal here, even one that could clear, such as unsettled inbound: the scope is frozen and only one Start subject per stage may carry possible dispatch, so the scope can never be replaced. A Start settled `operator_required` before
its mark sent nothing: it is not in flight, it frees its subject, and only a
changed scope is offered again, so the same campaign is not read every run. A
Start that becomes `unknown` (an ambiguous result or a lapsed mark) or needs an
operator after it may have been sent records `start_unknown` or
`start_operator_required` on the stage and stays frozen.

`private.linkedin_stage_takes_imports` decides whether a stage may receive
another import. A stage whose Start is acknowledged takes imports. Before that
it takes none while its Start is in flight (queued, claimed, possibly sent,
unknown or awaiting an operator after it may have been sent,
`private.linkedin_stage_start_in_flight`), while a Start-blocked reason is
recorded, while a lead possibly in the campaign is stopped, held or has
unsettled inbound, or once `private.linkedin_stage_import_count` reaches the
1,000-member subject cap. Until the Start is acknowledged the cap is also
checked before each import; after that no cap applies. The run
that writes a Start offers no import for that stage, and a requeued import into
such a stage is not reclaimed and returns its reservation (`deferred`). A held
stage spends no invite or message budget. Imports into a started campaign are
sent at once, and each is fenced at its own mark by the full scope refusal.

## Locks

The claim fences every Role with due work before serving any: a lapsed lease,
a due requeued dispatch, a ready head, or a Start to consider, on a sender
whose current grant for the Company is bound to the worker's key. It takes the
`campaign-role:` advisory locks, then Role rows, then campaign rows, each in
Role id order and `FOR UPDATE`. `FOR NO KEY UPDATE` would still conflict with
Stop, reply capture and the mark, but the claim's own subject registration
takes the same rows `FOR UPDATE`, and upgrading after enrollment locks would
wait on foreign-key share locks out of order. Cursor order decides which Role
is served, never lock order.
The sender authority lock is only tried, so a claimer never waits on it.
The mark takes the sender authority lock, the Role advisory lock, Role and
campaign rows, the stage, the recipients' enrollments, the import's actions
and participations, the sender account and then the dispatch. Reply capture
and Stop also lock Role rows before enrollments. The suppression cascade takes
no Company, Role or campaign lock: it locks people, candidacies, memberships
and then enrollments, and never waits on a Role or stage the mark holds, so it
cannot close a cycle with a mark either.

## Clocks

`private.linkedin_next_window_slot` moves an instant to the next send-window
opening. Waits add absolute intervals before it, so DST changes keep 24 hours
exact. `app.linkedin_provider_gates` paces requests per workspace and holds a
cooldown after a 429. Negative controls and reply settlement never consult it.

## Observation

`observe-linkedin-delivery-v1` runs every ten minutes. It leases due rows of
`app.linkedin_delivery_observations` and reads scoped campaign-lead pages.
`private.apply_linkedin_lead_readback` applies each lead at the database
clock.

- A sent invitation or message sets `sent_observed_at` on
  `app.linkedin_enrollment_actions`. It records contact history, but it is not
  `actual_sent_at`.
- The first observed `ConnectionAccepted` is the acceptance time. The message
  becomes eligible at the next window slot 24 hours later and its stage is
  requested.
- A lead missing from a page never proves absence. A different member identity
  changes nothing.
- Closed enrollments and readback older than 100 days complete without a read.

HeyReach activity clocks never become sent or acceptance times. Step results
carry dispatch or observation ids and codes only.

## Data

| Table                            | Holds                                                                                            |
| -------------------------------- | ------------------------------------------------------------------------------------------------ |
| `linkedin_provider_gates`        | Per-workspace spacing and 429 cooldown.                                                          |
| `linkedin_role_delivery_cursors` | Round-robin position of each Role on a sender.                                                   |
| `linkedin_delivery_dispatches`   | Durable intent for one import or one Start. At most one non-refused dispatch per effect subject. |
| `linkedin_delivery_observations` | Bounded readback work for acknowledged imports.                                                  |

`app.linkedin_campaign_stages.delivery_start_blocked_reason` and
`delivery_start_blocked_at` hold the last reason a stage's Start was held.

`app.linkedin_enrollment_actions.sent_observed_at` records the first observed
send. The schema floors are in `packages/database/src/schema-compatibility.ts`:
web and the minimum runtime need `20261127081500`, and the worker needs
`20261127081600`.

## Gates

| Gate or input               | Effect                                                                               |
| --------------------------- | ------------------------------------------------------------------------------------ |
| `HEYREACH_DELIVERY_ENABLED` | Workflows-only exact-`1` gate. Composes `addLead`, `startCampaign` and scoped reads. |
| `HEYREACH_API_KEY`          | Required with the gate. Its sha256 is the credential binding.                        |
| `HEYREACH_WORKSPACE_ID`     | Required with the gate. Claims for another workspace are not sent.                   |

The gate is blank in provider-free tests and forced off in the cloud and Codex
agent environments. The provider composition exposes no Pause, Stop or other
mutation.

## Invariants

- `private.linkedin_positive_effect_is_current` requires current authority and
  a `prepared` stage on a healthy original sender with no open incident.
- Possible dispatch is durable before HTTP. A lapsed claim after the mark
  settles `unknown` and never calls HeyReach again.
- At most one non-refused dispatch exists per effect subject.

## Known gaps

- `campaign_restart` is a grantable kind but no processor performs it.
- Already-connected leads are not handled: `already_connected_readback` is
  named but no code skips acceptance for them.
- The `DRAFT` requirement before Start is enforced only in the processor.
- No concurrency test proves that a manual Triage reply mark and a delivery
  mark for the same sender serialize. Both take the sender authority advisory
  lock.
- No page reads `delivery_start_blocked_reason`. Operators read it with the
  operator command's `status`
  (see [linkedin-delivery-authority.md](linkedin-delivery-authority.md)).
- A stage stays frozen, with its reason recorded, when its Start is `unknown`
  or needs an operator after it may have been sent (`start_unknown`,
  `start_operator_required`, including five definite rejections), when a Start
  that may have been sent is refused for a condition that cannot clear
  (`provider_campaign_paused`, `activation_superseded`, `recipient_held`), when
  a Start settled `operator_required` before its mark has no changed scope to
  offer (imports stay closed, so the scope cannot change), or when its Start
  scope exceeds the 1,000-member subject cap.
- A lead whose import may be in the provider campaign and that carries a Stop
  execution or intent holds the stage's Start, and its imports, for good; a
  Start that may already have been sent is refused with `recipient_held`.
  `app.linkedin_control_executions` has no state that certifies a lead's
  cancellation (`observed_paused` and `observed_inactive` are readback facts),
  so no exit path exists until PRO-609 proves one.
- The fairness order is a provisional policy.
