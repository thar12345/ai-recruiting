# Triage planning handoff: existing outreach and sending

**Status:** Active planning context, not an approved Triage architecture.<br>
**Last verified:** 2026-09-16.<br>
**Verified code checkpoint:** The combined Sending source at `a7841201` passed local checks, 226 browser cases and 147 SQL suites / 6,078 assertions. The [merge integration record](../sending-merge-integration.md) owns source checkpoints and the migration identity correction; each linked PR records its final merge and exact-head checks. The [Sending QA handoff](../sending-qa-handoff.md) preserves detailed QA and live-provider evidence.<br>
**Sending QA stack:** [#473](https://github.com/provena-eng/provena-os/pull/473) → [#477](https://github.com/provena-eng/provena-os/pull/477) → [#480](https://github.com/provena-eng/provena-os/pull/480). The user explicitly authorized this ordered merge on September 16. Verify the linked merge records before using the stack as an implementation base. Deployment and release activation remain separate.

This is the starting context for a new Triage planning session. It summarizes
the existing producer and its safety boundaries; it does not replace the PRD,
accepted architecture, migrations, or code. Recheck the PR/base before designing
against a fix: present in this worktree does not mean merged, deployed, enabled,
or proven against a live provider.

## Start here

The integrated Sending source has 186 migrations, schema head/worker
minimum/global runtime floor `20260916140000`, and web minimum
`20260915070000`. Main's Company migration owns `20260915070000`; Sending's
historical projection migration becomes `20260915070001` only in integration
source. Older revision and no-merge statements in dated QA evidence are not
current migration or authorization instructions.

The operator remains frozen on `b2784d60` / schema `20260915090000`, with ordinary
release disabled. Its ledger, active canary and private runtime handoff are not
changed by this integration. Do not apply the merged migration sequence to that
divergent ledger or reuse the operator for Triage implementation.

Use `main` after all three PRs are merged and its checks pass. Develop in a
separate worktree and development database. Until then, a dependency on these
fixes needs an explicitly pinned stack head and its passing checks. Do not use
the original operator checkout or a planning branch as that verified base. The [Sending QA handoff](../sending-qa-handoff.md) owns current runtime,
branch and verification status; this document owns the Triage integration
boundary.

Read this file, then the relevant sections of:

- [PRD §3.5 and Triage screen requirements](../../PRD.md): desired product behavior.
- [Sending architecture](../sending/architecture.md): particularly observations,
  conversation identity, recoverable Triage handoff, controls, and release gates.
- [Sending QA evidence and remaining work](../sending-deep-qa.md).
- [Outreach shared decisions](../outreach/decisions.md).
- [README current implementation boundary](../../../README.md).
- [Integration contracts](../../INNGEST_AND_INTEGRATION_CONTRACTS.md),
  [database architecture](../../DATABASE_ARCHITECTURE.md), and
  [Supabase implementation rules](../../SUPABASE_IMPLEMENTATION.md).
- [Design handoff build notes](../../design_handoff_provena_os/README.md),
  [localization](../../LOCALIZATION.md), [colour](../../COLOUR_SYSTEM.md), and
  [typography](../../TYPOGRAPHY.md) before designing the actual screens.

Some older instructions/descriptions still say that nothing sends, or describe
a fixture Triage screen. Inspect the checked route and runtime composition:
the current production Triage route is an authenticated **unavailable screen**,
not a working inbox. Do not use a fixture component or precreated table as
evidence that a product workflow exists.

## 1. What exists, and what Triage still owns

Sending already records outbound facts and inbound replies, preserves
conversation identity, stops applicable sequence work, and leaves durable
classification handoffs. It does **not** classify those replies or make Triage
available.

Existing execution paths include campaign copy/versioning, client-review
attestation, provider campaign controls, lead enrollment/release and stop
controls, webhook ingestion, provider-history reconciliation, and protected
Members projections. Their presence does not imply that ordinary sending is
enabled: provider configuration, independent gates, mailbox readiness, account-
bound release evidence and current day authorization all matter.

Triage still needs its own persisted, authorized inbox/thread reads, matching
resolution, classification worker, human actions, reply drafting/sending,
feedback, and downstream submission integration. Existing tables and helper
ports are foundations, not proof that those paths work.

The checked `/triage` route calls `requireMember()` and renders
`TriageUnavailableScreen`. The older `triage-screen.tsx` is not the production
route. Members must not link an actual reply into a fabricated fixture thread.

## 2. The outreach message's identity and provenance

A Person is not interchangeable with a Role candidacy, campaign membership,
sequence enrollment, provider lead, conversation, or message.

- A Company owns Roles. A campaign belongs to a Role.
- A campaign membership associates a candidate with that campaign.
- A sequence enrollment is a specific execution, with its own mailbox/contact,
  provider mapping and historical state. Reassignment can create a successor;
  it must not rewrite the history of its predecessor.
- A Role can have multiple sending mailboxes. Provena's provider campaign is
  mailbox-specific; an Instantly campaign ID is not the local campaign ID.
- Sequence versions and steps are immutable. Actual provider serialization and
  source-step mappings are retained. The current editor version is not proof
  of what an earlier email contained.
- Sending composes the sender closing from the chosen mailbox identity.
  One Role sequence is shared across recipients, with registered variables;
  V1 per-candidate personalized copy was explicitly cut from the PRD.
- Outbound messages/delivery observations retain actual send evidence. A
  configured sequence, queued enrollment, provider acceptance, or campaign
  labelled Completed is not proof that every step was sent.

For thread history and AI grounding, use persisted, attributed messages and
their provenance. Do not reconstruct earlier sent text from today's sequence
editor or today's contact address.

Key storage includes `campaign_versions`, `campaign_steps`,
`campaign_memberships`, `sequence_enrollments`, `sequence_step_executions`,
`provider_campaigns`, `provider_campaign_serializations`, `messages`,
`message_delivery_events`, `conversations`, and `enrollment_conversations`.
Consult the migrations and [Prisma projection](../../../packages/database/prisma/schema.prisma)
for exact columns, constraints and ownership.

The checkpointed remaining-plan follow-up adds `sequence_send_plans`,
`sequence_send_plan_steps` and `sequence_slot_fulfillments`. A Member's
current remaining sequence can span versions; the original publication and
release version never become a mutable record of all sent copy. A physical
slot may be proven complete while identical historical bodies leave exact
copy-version attribution unresolved. Triage must preserve that uncertainty.

Do not infer content format from a field ending in `Text`. Instantly's
observed outbound history was HTML-only, and Sending preserves its exact
HTML for copy attribution. Inbound reply normalization remains a separate
plain-text/unavailable contract. Render neither raw provider markup nor stored
outbound evidence as trusted HTML. Follow-ups inherit the original sent
thread subject even if the first-step template subject is edited later.

## 3. How an inbound reply reaches Triage's boundary

The current flow is:

1. An authenticated provider callback or a bounded provider-history read
   supplies an observation.
2. Sending durably records evidence and validates provider connection/workspace,
   campaign, mailbox, lead/address mapping and enrollment identity together.
3. A sufficiently attributed reply is reduced into a conversation, inbound
   message, reply, local sending stop/hold work, and pending Triage handoff.
   These business writes belong to the protected reply command, not separately
   committed application calls.
4. An unmatched/conflicting reply remains durable, without invented ownership.
5. The generic outbox dispatcher publishes identifiers-only classification
   intent. Publishing does not mean a classifier received or processed it.
6. A future Triage consumer must reload the private content and ownership,
   persist its result safely, and acknowledge the exact delivered handoff.

Relevant code:

- [Observation router](../../../packages/application/src/sending/observation-router.ts)
  and [inbound reducer](../../../packages/application/src/sending/inbound-observation-reducer.ts).
- [Reply capture application contract](../../../packages/application/src/sending/reply-capture.ts)
  and [identity rules](../../../packages/domain/src/sending/reply-capture.ts).
- [Protected reply repository](../../../packages/database/src/sending-reply-repository.ts).
- [Observation/conversation/handoff migration](../../../supabase/migrations/20260908050000_webhook_intake_and_observations.sql).
- [History composition](../../../apps/workflows/src/lib/sending-history.ts)
  and [reconciliation scheduler](../../../apps/workflows/src/inngest/reconcile-sending.ts).
- [Provider reply-content normalization](../../../packages/integrations/src/outreach/reply-content.ts).

### Identity and unavailable content are first-class states

A round-tripped `provena_enrollment_id` alone is not authority. An email-address
match must not override contradictory campaign, mailbox, thread or Company
evidence. Provider reply-step metadata need not identify the email being answered.

An enrollment can have a provisional conversation before a provider thread
exists. Binding or merging a thread must preserve same-owner identity and
deduplication. A null thread ID is not a deduplication key.

Replies can arrive from an address different from the outbound lead address.
Sending can preserve that observation and `address_differs` when the other
identity evidence is consistent; it does not automatically create/select a
new contact or authorize sending to that address.

A callback may omit the actual reply body. Content is normalized to plain text
or explicitly marked unavailable; unavailable is not an empty message and must
not be classified as if the candidate said nothing. Later history can provide
additional evidence. Do not render provider HTML unsanitized.

Unmatched email is a real supported safety outcome, not just a LinkedIn case.
The PRD's statement that only LinkedIn will be unmatched is an optimistic product
assumption that planning must reconcile with the checked email identity rules.

## 4. Sending safety boundaries Triage must preserve

### A reply stops sending before classification

Recording an attributable reply applies local terminal/cancellation/hold work
and queues applicable provider Stop intent independently of AI or a human
opening the thread. Provider-confirmed stopping is a separate observation:
“stop requested” must not be displayed as “provider stopped.”

For an active/pending source enrollment, the reply reducer marks it replied,
completes its membership, cancels remaining non-terminal step executions, and
queues the applicable provider Stop. It advances candidacy to replied where the
existing state machine permits.

Other non-terminal enrollments for that Person **at the same Company** receive
reply holds and applicable Stop intent. This is not a cross-Company suppression,
a whole-mailbox halt, or permission to alter unrelated people.

Some held enrollments have no controllable provider campaign (for example an
inactive LinkedIn lane). The contract distinguishes queued provider controls
from held work with no control. Do not collapse those counts into confirmed
stops.

### Late facts preserve history

A reply after completion, manual stop or reassignment still creates reply
evidence and Triage work. It does not reactivate the historical enrollment or
erase why it ended. An eligible current successor of the same membership is
handled under Sending's successor rules; other memberships at the Company use
reply holds.

A late outbound event may still establish an actual send even after a reply.
Record that evidence without reopening the sequence. “No response” must not
remain the Members presentation after a genuinely matched late reply.

### Labels, decisions and holds are different things

Keep these independent:

- Receipt/content availability.
- Match/ownership state.
- AI predicted label and current human-correctable label.
- Unread/opened/handled state.
- Sending execution state, hold reasons and provider control confirmation.
- Human outcome such as Decline, Not Interested or Submit.

An AI Interested label does not resume the sequence. Other, including a machine
reply, does not automatically remove reply holds. Opening a thread, marking it
read, relabelling it or retrying classification must not change sending.

Decline means the CPL rejects this candidate for this Role: the PRD says **no
suppression**. Not Interested reflects the candidate declining and requires
Company-wide suppression plus a candidate-sourced reason. Decline requires a
CPL-judgment reason. Preserve those distinct feedback sources.

An AI label must not silently become an irreversible human outcome. Planning
must explicitly decide how the PRD's automatic unsubscribe/not-interested
suppression interacts with classifier confidence and CPL confirmation; do not
invent that policy while implementing a label write.

### Sending again needs a deliberate command

The PRD's “use my other email and resume” requirement is not an implemented
shortcut. Define its authority, contact verification/selection, immutable
history, suppression/hold handling, successor enrollment and provider
confirmation before making it a button.

Do not clear all holds to satisfy a resume. Role pause, reply hold, Company
suppression, mailbox health, address safety, current reviewed copy and day
allowance remain independent. Use the existing protected/application boundaries
rather than writing enrollment status or Instantly leads directly.

A manual conversational reply is a **new Triage provider-write capability**,
not reuse of sequence activation or proof that such a send endpoint is wired.
Define exact thread/mailbox ownership, idempotency, ambiguous-result recovery,
message persistence and applicable suppression/compliance policy. Preserve the
actual original mailbox where appropriate; do not pick an arbitrary mailbox
from the Role.

## 5. Existing handoff contract: extend, do not replace

The registered event is `provena/reply.classify.requested.v1`.

- `recordId` is the inbound `app.messages.id`, also `replies.message_id`.
- It includes `dispatchGeneration` and the standard outbox/correlation IDs.
- Company, Role and candidacy IDs can be null for unmatched work.
- Message bodies, addresses, profile content and model prompts do not belong in
  events, logs, job summaries, URLs or client error messages.
- Reload ownership/content inside a guarded sensitive worker step.
- `app.reply_classification_handoffs` and `reply_handoff_dispatches` preserve
  pending/failed/accepted state and exact delivery generations.
- Due recovery appends bounded retry generations; the generic dispatcher remains
  the publisher. Explicit backfill is separately bounded.
- `private.acknowledge_reply_handoff` accepts an exact generation with durable
  publication evidence. It may accept a previously published generation even
  after recovery minted a newer one. Do not require “latest generation only”
  and accidentally lose an already delivered result.
- Publisher success is not Triage acceptance. Do not acknowledge before the
  consumer has durably accepted responsibility under its designed contract.

See the [event schema](../../../packages/contracts/src/outbox-events.ts),
[acknowledgement use case](../../../packages/application/src/sending/reply-handoff.ts),
[recovery use cases](../../../packages/application/src/sending/reply-handoff-recovery.ts),
and [handoff recovery tests](../../../packages/application/test/sending/reply-handoff-recovery.test.ts).

The existing `replies` foundation includes `match_status`, `predicted_label`,
`current_label`, `triage_status`, `classifier_ai_run_id`, `lock_version`,
opened/handled timestamps, handler identity, close outcome and address/thread
evidence. There are `reply_label_events` and `triage_edge_cases` foundations too.
Sending leaves labels null and work unread; the existence of these columns
does not grant runtime writes or implement classification.

Triage needs to decide whether acknowledgement means durable intake or completed
classification, then implement crash-safe ownership and recovery consistently.
Model failure must remain visible/retryable without releasing sending holds or
losing the original reply.

## 6. UI and downstream product requirements

The PRD calls for:

- One inbox grouped Company → Role, with Email/LinkedIn channel tags.
- Interested / Not Interested / Other tabs and a separate Unmatched matching
  bucket with its own unread count.
- Full chronological message history and a visible relabel action.
- Submit, Decline, Reply and Not Interested actions; distinct required reason
  capture for the two closing decisions.
- Suggested replies and grounded submit-note drafts, with human editing.
- A Submission and client Slack card after explicit Submit.
- Read-only HeyReach reply synchronization; in-OS LinkedIn reply sending is
  conditional, with a copy-and-paste fallback.

These are requirements, not implemented Sending capabilities. No checked Triage
classifier, HeyReach inbox sync, conversational reply-send flow or end-to-end
Triage → Submission → Slack path has been verified by this QA.

Submission notes must be grounded in the candidate profile and actual reply.
For the client-facing transcript, follow the PRD's restriction on revealing
candidate contact details before intro approval. Do not expose raw provider
headers or contact fields merely because the worker can read them.

Authenticated Members reads already expose reply/match state, pending handoff
and unavailable Triage state. Coordinate the first real Triage links/counts with
those projections; persist actual identities and test updates while the page
stays open, as well as reload. Unmatched counts must survive an otherwise empty
Members page.

## 7. QA status and branch-sensitive dependencies

### September 16 implementation entry point

Triage development can proceed while the elapsed-day sending experiment runs.
The remaining provider counter/calendar/reopen proofs are release requirements,
not a prerequisite for implementing protected inbox reads and a recoverable
classifier against synthetic replies. Keep general sending disabled and use
the exact existing classification handoff rather than inventing a parallel
reply-ingestion path.

The existing operator upgrade has completed; that does not deploy the newest
QA code. The real-database test exposed bigint decoding and terminal replay
defects; their reviewed repair passes actual PostgreSQL/Prisma reads and the
protected-command suppression race proof. Repeated browser Back/Forward now
preserves drafts, and explicit Discard clears them. The integrated branch
passed 11,306 local tests and both builds; it still needs its own authenticated
CI. These fixes do not change the classification event or its acknowledgement
contract. Check the
[current QA record](../sending-qa-handoff.md) and exact PR heads before choosing
an implementation base; an earlier passing run is not evidence for a later head.

The immediate Triage handoff is therefore:

- Build against the existing message/conversation/reply identities and the
  identifiers-only `provena/reply.classify.requested.v1` event.
- Preserve reply-triggered sending stops independently of classification.
- Decide durable acceptance and human-versus-classifier race semantics before
  wiring the consumer or acknowledging its handoff.
- Coordinate changes to reply capture, suppression, enrollment controls and
  shared Members projections with the Sending branch.
- Treat conversational reply sending and alternate-address resumption as new
  capabilities with their own provider/idempotency proof, not as existing APIs.

### Earlier checkpoint history

At the verified baseline, PR #473 contains fixes/tests for provider step
coordinates, reply-versus-resume stopping, final-send completion and bounded
recovery, missed-send history reduction, bounce-before-send, late-reply Members
projection, UI refresh/edit preservation, and truthful requested-versus-confirmed
campaign copy.

The exact baseline passed repository checks, both builds, database CI and
browser CI. Evidence is in the Sending QA plan/PR. These are automated/synthetic
results, not blanket proof of live deliverability or Triage.

The authorized low-volume live tests observed an initial email, a reply/native
stop, and a separate accelerated two-step follow-up sequence. They did not prove
a normal multi-day UI-driven journey, mailbox warmup, all provider release
capabilities, or a working Triage consumer. Spam placement was observed in one
test; successful API sending does not imply inbox placement.

**Work in progress on 2026-09-15, not part of the baseline commit:**

- Current-generation safety Pause before rapid edited Resume.
- Explicit safe pause/configure/activate ordering for next-day reopening.
- Correct day-authorization identity so a completed Resume replay does not
  reconfigure the campaign.
- Connecting account/credential-bound release evidence to the day-control loader.
- Reachable read-only recovery of older ambiguous provider controls, preserving
  their original identity and blocking conflicting newer effects.
- Same-Role UI → real database → production worker → fake provider → UI tests.

The control/recovery follow-up is now committed at `ad887d93`; its exact-head CI
is running, so it is not a replacement for the fully verified baseline above.
Actual restricted-command/worker tests passed normal and rapid lost-response
Pause/edit/Resume with real two-minute leases and no duplicate provider calls.

A subsequent acceptance check found that existing enrollment-version joins
misattribute edited sends and fail to replan added/removed steps or offsets.
The next repair is introducing a current remaining-step plan while preserving
original publication/release history and actual per-send evidence. Triage must
not infer what was sent from an enrollment's original version, a current
campaign pointer, or a provider ordinal alone. Proven delivery/slot completion
and exact copy-version attribution are distinct facts; identical copy across
versions can leave the latter unresolved without inventing precision.

These changes touch shared controls/read models and are not yet fully verified.
Recheck their final commits and CI before depending on them. Do not declare
sending production-ready, authorize evidence using synthetic fixtures, enable
global release, reset an operator database, or infer a merge from this handoff.

## 8. Decisions the Triage architecture must make explicitly

1. Ownership and acceptance semantics for classifier jobs and handoff
   acknowledgement, including retries, stale results and human relabel races.
2. Protected matched/Unmatched reads and manual linking, with conflict handling,
   immutable evidence and post-link classification routing.
3. Whether counts/read state are per reply, conversation, Member or shared CPL
   queue, and what a new message does to a previously handled conversation.
4. Treatment of unavailable body, multiple replies, changed sender addresses,
   automated messages and contradictory classification.
5. Which labels are suggestions versus explicit actions, and when
   unsubscribe/not-interested suppression is applied.
6. Safe manual response sending and alternate-address resumption; neither is a
   direct status update or a bypass around Sending's ordered controls.
7. Feedback provenance, submission idempotency, Slack delivery recovery and
   contact-detail disclosure boundaries.
8. Existing pending/failed handoff backfill, rollout gates, operator visibility,
   retention and bounded recovery before enabling the real inbox.

## 9. Minimum cross-project acceptance tests

Use the same persisted candidate/membership through each whole story:

- Actual reply capture stops future work while classification is unavailable,
  refused, timed out or retried.
- Duplicate webhook + history replay gives one logical inbound reply and no
  duplicate classification result, notification, submission or send.
- A previously published older handoff generation can finish safely after a
  newer retry exists; an unpublished/forged generation cannot acknowledge.
- Classification finishing after a CPL relabel cannot overwrite the human
  decision. Concurrent human actions cannot silently overwrite each other.
- An unmatched email remains visible without cross-Company attribution; manual
  linking is audited, authorized, idempotent and scope-checked.
- Missing content is visibly unavailable; later content recovery does not
  duplicate the thread or pretend an empty body was classified.
- A late reply after completion/stop/reassignment appears in history and Members
  correctly, preserving historical execution and stopping the correct successor.
- Reply concurrent with Resume, suppression or final send retains every fact and
  does not allow a stale worker to reactivate sending.
- Decline does not suppress; Not Interested applies Company-scoped suppression
  and the correct reason/feedback source.
- Manual response/alternate-address operations survive lost provider responses
  without duplicate mail or clearing unrelated holds.
- UI counts, unread/opened/handled states and deep links persist after reload,
  update while open, enforce Member access and reveal no other Company's data.
- Submission/Slack retries preserve one decision and comply with transcript
  privacy requirements.

## Coordination for a new session

You can architect Triage now; the remaining Sending QA is not a design blocker.
Use a separate branch/worktree. Coordinate before changing reply ingestion,
identity matching, `record_reply`, enrollment controls, handoff semantics,
suppression, or Members projections. Keep migrations additive and forward-only,
read the nearest repository instructions, and never replace protected commands
with direct runtime table writes.

The user's current instruction is **PRs are allowed; merges require a new
explicit instruction**. Do not treat historical broad GitHub permission as
permission to merge.
