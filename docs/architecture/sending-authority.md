# Sending authority and provider execution

This page covers what must be true before a provider effect spends money or
contacts a person, how effects are executed once, and how provider facts return.
The flow is in [outreach-and-sending.md](outreach-and-sending.md).

## Authority layers

A positive, spend-increasing provider effect needs all of the following:

1. Both deployables have the gates open. See the gate table in
   [outreach-and-sending.md](outreach-and-sending.md).
2. A Member's durable intent: Launch or Resume after client review of the exact
   version, by an active Member (`requireActiveMember`). The scoped policy accepts
   only grant Members.
3. Product eligibility, checked in SQL under locks: launch gates, origin-specific
   mailbox readiness, identity, no halt, day window and allowance, suppression,
   and a verified personal contact.
4. Effect admission, checked immediately before the HTTP call.
   - General policy: `private.admit_sending_release_effect`, created in
     `supabase/migrations/20260913161000_sending_release_effect_admission.sql`. It
     matches the control request's claim and effect fences against a current,
     unrevoked `sending_release_authorizations` row. The row binds to capability
     evidence for the same provider connection, workspace key and a SHA-256 of the
     workflow's own `INSTANTLY_API_KEY`. Admitted effect kinds are
     `campaign_activate`, `leads_add` and `lead_resume`. Outcomes include
     `admitted`, `revoked`, `stale_control`, `operation_not_admitted` and
     `scope_mismatch`. Revocation and admission contend on the same row, so their
     order is serialized.
   - Scoped policy: `admitScopedSendingControl` checks the exact grant and refuses
     `lead_resume` for individual leads.
   - Both policies recheck the Company's outreach policy before and after their
     locks through `private.outreach_provider_effect_conflict`. It reads every
     recipient of the control in one `private.outreach_conflict_reasons` call and
     refuses with the highest-priority code: `prior_role_contact`,
     then `concurrent_outreach`, then `outcome_uncertain`.
   - A database timeout during admission is a refusal named
     `release_authority_timeout`, never an admission. `packages/database/src/database-timeout.ts`
     classifies it. `apps/workflows/src/lib/sending-release-admission.ts` logs
     `sending_release_admission_timed_out` with only the operation and elapsed
     time. A sending-day control that exhausts its retries on it records that
     code, not `provider_unavailable`.
5. Authority records are written only by operators.
   `scripts/operators/sending-release-authority.ts` runs as the non-login role
   `provena_release_operator`. Ledgers are append-only and empty by default. A
   migration creates no authority. The production entry point is
   `.github/workflows/production-sending-authority.yml`, a manual workflow on
   `release-candidate/<full-source-sha>`. A source preflight without production
   environment access requires the branch suffix, workflow SHA and checkout
   commit to match an exact 40-character lowercase hexadecimal SHA merged into
   main. Only then does the protected production job validate its target.
   New authority also requires successful CI and Database main-push runs for
   that exact commit and the release-lane guard. Revocation has its own
   concurrency group and skips those positive checks, while retaining source
   and target validation. The operator runtime rejects main and candidate refs
   that do not match `GITHUB_SHA`.
   `scripts/operators/production-sending-authority.ts` validates bounded JSON,
   requires an explicit evidence-review attestation, and matches the supplied
   credential digest to the configured credential before recording evidence.
   It delegates to the existing operator and cannot open runtime gates.

General evidence and authorization can have a finite expiry or an explicit
non-expiring lifetime. The operator requires a timestamp or the literal `never`;
missing values are rejected. Non-expiring authorization requires non-expiring
evidence. Finite records retain their existing duration limits and are never
extended by a migration. A null `valid_until` represents the explicit non-expiring
choice in `supabase/migrations/20261020042521_support_non_expiring_sending_approval.sql`.
Revocation, provider binding, fresh connection health and every campaign check
still apply. The highest authorization generation is selected before validity
checks, so revoking it never restores an older approval. Scoped grants retain
their fixed expiry.

The same workflow's `verify-credential` operation retains the source, target,
CI, Database and release-lane checks. It runs
`scripts/operators/production-sending-credential.ts`, which makes one bounded
`GET /api/v2/workspaces/current` and requires the expected workspace. Its
GitHub artifact contains the workspace key, credential SHA-256 and observation
time, with one-day retention; it never contains the credential. The probe
makes no database writes, records no capability evidence and grants no sending
authority.

Negative effects (pause, lead stop, reads, reconciliation) bypass admission and
stay available after revocation. Fail closed therefore means no new spend or
contact without fresh proof, while stops always proceed.

## Scoped sending acceptance

A scoped grant limits real sending to a named scope. The code is the migrations
from `supabase/migrations/20260920010000_scoped_sending_acceptance.sql` onward,
the composition in `apps/workflows/src/app/api/inngest/route.ts` that selects
`createScopedSendingCampaign` and `createScopedSendingStopRecovery` when a grant
is configured, and `recover-scoped-sending-stops-v1`.

- A grant binds one campaign, one inbox, one connection with its credential
  digest, one frozen copy, a fixed calendar and named Members. Approval reserves a
  lifetime email count per recipient. Amendments add one recipient or one extra
  email on a selected day.
- The grant sends nothing by itself. Exact-version review and Resume are still
  required. A later human Resume after a confirmed Pause continues the same scope.
- Tables: `scoped_sending_grants`, `_grant_members`, `_grant_days`,
  `_grant_revocations`, `_campaign_bindings`, `_enrollment_bindings`,
  `_lead_bindings`, `_stop_obligations`, `_effect_admissions`, `_stop_receipts`,
  and amendment, calendar and recipient tables.
- Operators in `scripts/operators/`: `scoped-sending-authority.ts`,
  `scoped-sending-adoption.ts`, `scoped-sending-health.ts`,
  `scoped-sending-calendar.ts` and `sending-mailbox-identity-alignment.ts`. Each
  restricts the environments it may target.
- The hosted health probe is `.github/workflows/scoped-sending-health.yml`.

## Provider execution model

- Store: `app.idempotency_records`, one row per `(scope, idempotency_key)`. The
  insert is the lock. Port: `ProviderIdempotencyPort` in
  `packages/application/src/provider-effects.ts`. The generic protocol is in
  [background-jobs.md](background-jobs.md).
- Keys: scope `provider_effect:instantly` and key `v1|instantly_<effect>|<subject
uuid>`, for example `v1|instantly_leads_add|<batch id>`. Orders use
  `instantly_dfy_order` and `instantly_extra_accounts_order`, keyed on the outbox
  event. The provider offers no idempotency key, so this store is the only dedupe.
- Calls: `callProviderWithDeadline` in
  `packages/integrations/src/outreach/execution.ts` enforces a real `AbortSignal`
  deadline. A timeout or abort is `ambiguous`, never transient. HTTP mapping:
  429 rate-limited, 5xx, 408 and 425 transient and retryable, 401 and 403
  unauthorized, 409 conflict (reconcile first). `ProviderCallError` carries no
  body, URL or headers.
- Campaign and lead controls add two fences, a resource-owner claim and an effect
  claim. A control is claimed, rechecked under fresh protected facts, called once
  and settled atomically. A stale success is kept as evidence only.
- Ambiguity: an ambiguous effect keeps its claim, is marked ambiguous and raises a
  `provider_failure` operator task. It is never retried automatically. Readback
  reconciliation, where the provider supports it, or an operator's
  `private.release_provider_effect` resolves it. In `ordered-leads-add.ts`, only
  the adapter's typed `not_dispatched` proves non-dispatch. Any throw settles as
  ambiguous.
- Adapter: `packages/integrations/src/outreach/instantly/client.ts` over the
  official SDK. See [providers-and-integrations.md](providers-and-integrations.md).

An exhausted initial launch can be retried only through
`private.retry_unattempted_sending_launch`, granted to `provena_release_operator`.
It requires an active Member identity, the expected generation, the unchanged
reviewed version and an active campaign and mailbox. It refuses serialization,
provider mappings, dispatch, effect claims, settlement receipts and competing
work. The original failed transition stays terminal. The command abandons its
untouched control and atomically records a new generation, launch outbox event,
idempotency receipt and audit link. Ordinary worker readiness and effect
admission still apply. Late callbacks from the failed generation cannot change
the successor. The command is defined in
`supabase/migrations/20261104015809_retry_unattempted_sending_launch.sql`.
Neither migrations nor workers invoke it automatically.

## Webhooks

- Route: `apps/workflows/src/app/api/webhooks/instantly/[connectionPublicId]/handler.ts`.
- Authentication is a constant-time bearer check against `INSTANTLY_WEBHOOK_SECRET`
  plus a UUID connection public id that must exist and be unrevoked. The provider
  signs nothing. The secret is a header set on each per-campaign all-events hook
  (`packages/integrations/src/outreach/instantly/webhooks.ts`).
- Limits: a bounded body, strict UTF-8, and `parseInstantlyWebhookPayload` in
  `packages/contracts/src/instantly-webhooks.ts`. Known events: `email_sent`,
  `email_bounced`, `reply_received`, `campaign_completed`,
  `campaign_completed_for_lead_without_reply`, `lead_not_interested`,
  `test_event`.
- Dedupe: a content-derived key (`deriveInstantlyDeliveryKey`) plus the payload
  SHA-256 in `webhook_dedupe_keys` for a bounded window, because retries carry the
  original timestamps.
- Privacy admission precedes payload, dedupe and outbox storage. A known
  mailbox is required; client-connected mail also needs immutable recipient
  ownership predating the event. Missing-mailbox informational events are
  ignored. The guard is `private.sending_mail_is_in_scope`.
- Storage: admitted raw payloads go to `webhook_inbox.payload_json`. After retention,
  `redact-webhook-payloads-v1` replaces it with a redaction marker and keeps the
  hash, routing and outcome. Pending rows past retention dead-letter first.
  Outbound evidence acknowledgements are redacted on a longer window.
- Event handling: `email_sent` confirms a send, `campaign_completed*` completes a
  sequence, `email_bounced` invalidates a contact, `reply_received` captures a
  reply.

## Observation, history and reply handoff

- Webhooks and polling converge on `sending_observations`. Reducers in
  `packages/application/src/sending/`: `send-observation.ts`, `bounce-application.ts`,
  `complaint-application.ts`, `reply-capture.ts` and `observation-router.ts`.
  Attribution reads only the version stored on the execution.
- A send webhook is provisional until outbound history names the same message.
  When the callback carried the provider email id, that exact id is the match,
  however late the callback was delivered. A different id never matches.
  Callbacks without an id match only within 60 seconds of the history row. The
  rule is applied in `planOutboundAttribution`, `list_relevant_provisional_sends`,
  the attributed acknowledgement proof and the inherited-subject proof
  (`supabase/migrations/20261118221512_attribute_late_send_webhooks_by_email_id.sql`).
- A sequence completion waits as a pending observation until every step is
  attributed. If it is still waiting a day after delivery and after an hour of
  reclaims, `process-webhook-inbox-v1` raises a `sending_attention` task
  (`sending_completion_evidence_stalled`), counted on the Settings sending health
  card. `private.finalize_webhook_delivery` completes the task when that
  delivery is finalized.
- Client mailbox privacy admission also guards observation and lower-level
  reply writers, including content attachment to legacy observations. Ignored
  inbound history advances its cursor without persisting an observation.
  Historical disconnected owners remain eligible for late outreach replies.
  Provisioned mailboxes retain unmatched reply capture. The boundary is in
  `supabase/migrations/20261117030958_guard_client_mailbox_inbound_privacy.sql`.
- Replies use `private.find_enrollment_for_reply` to compare the provider match
  with all historical owners of that mailbox and recipient on the connection,
  including any owner of a different actual reply sender address.
  Completed enrollments and retired campaigns remain plausible owners; only a
  settled before-dispatch refusal excludes a historical claim. Provider campaign,
  thread and echoed enrollment identifiers cannot resolve multiple owners.
  Ambiguous replies retain their message evidence in the unmatched Triage path.
  `private.record_reply` rechecks under canonical locks. A rejected pending reply
  recovers through `record_unattributed_inbound`: it rechecks historical conflict,
  clears only derived attribution and audits identifiers. Original evidence and
  digest survive; retries preserve late bodies and deduplicate provider emails.
  Send, bounce and stop evidence continues through the ordinary campaign matcher.
- Ownerless capture locks historical ownership before the observation and reply.
  First capture snapshots per-reply live-owner obligations in
  `reply_ownership_hold_obligations` and a `reply_ownership_ambiguous` hold.
  Duplicate capture cannot add later owners or recreate resolved obligations.
  Terminal history and unrelated recipients stay untouched. Unsent steps cancel.
  Stop intent marks work `stopping`; readback alone confirms `paused`. Missing
  provider scope raises an operator task and retains Stop intent.
- Authenticated Triage linking or dismissal resolves only that reply's
  obligations. Explicit Member Resume requires all obligations resolved, a
  confirmed pause and ordinary sending eligibility. A reviewed ambiguity hold
  may collapse into a provider-applied `replied_on_other_role` hold; that exact
  pair can Resume together. Other holds and unresolved obligations block it.
  See `supabase/migrations/20261117024942_add_reply_ownership_followup_holds.sql`.
- A hold during Resume preserves the exact in-flight effect claim and blocks
  new Resume dispatch. Release or settlement queues a compensating Stop through
  `private.queue_reply_stop_after_resume`; ambiguous outcomes need readback.
- History budget: the inbound, outbound and attribution scanners and Triage share
  one admission ledger per provider connection. It allows a bounded number of
  `emails.list` admissions per rolling minute plus a cooldown. A reservation is
  spent even if the process crashes before HTTP.
  Migration: `supabase/migrations/20260918180000_bound_shared_history_admission.sql`.
- `reconcile-sending-v1` is the polling backstop. It ensures webhooks, reads
  history, and recovers controls, campaigns, leads, reply handoffs and Triage
  reply sends.
- Retained outbound evidence has a local retry queue independent of provider
  history watermarks. The reconciler calls the bounded pass in
  `packages/application/src/sending/retained-attribution.ts` before scanning
  provider history, with its own bounded share of the run budget. Worker-only database doors recheck one resource per
  transaction through the existing identity, copy and acknowledgement guards.
  The queue holds copy refusals and missed callbacks (`send_callback_unobserved`)
  that now have an unbound send naming the same provider email id, campaign,
  mailbox and recipient in one enrollment. A missed callback with no such send
  is retained but not retried.
  Earlier sends establish subject evidence for later threaded follow-ups.
  Matching historical copies can fulfill one physical position while their
  exact execution remains unknown. Retries preserve evidence retention and
  send counts; they create no message, send intent or provider call. Only
  identifiers and aggregate outcomes leave PostgreSQL.
- Historical duplicate sends are corrected only through
  `private.correct_duplicate_physical_send_history`, granted to
  `provena_release_operator`. The door is defined in
  `supabase/migrations/20261020164531_correct_duplicate_physical_send_history.sql`.
  It requires an active Member identity, a webhook and history pair for the
  same provider email and scope, retained outbound evidence, and a matching
  expected ledger count proved by delivery facts. It removes one ledger debit
  and writes an immutable `sending_history_corrections` receipt plus an audit
  event. An identical request replays the receipt. Original observations,
  messages and delivery events remain intact. Send reduction, attribution,
  Triage thread reads and draft grounding exclude the corrected duplicate.
  Neither migration nor workers invoke this correction automatically. It
  creates no send intent or outbox event.
- Stop notifications may omit the mailbox when the connection, campaign and
  historical recipient ownership uniquely identify the enrollment. Supplied
  mailbox evidence must still agree. The application handler in
  `packages/application/src/sending/stop-echo.ts` calls the protected
  `private.record_stop_echo` reducer. It records an echo without confirming a
  control, changing an enrollment or creating a suppression. Unrequested stops
  remain operator evidence.
- `private.reconcile_missing_mailbox_stop_echo` repairs historical false
  conflicts only with retained matching transport evidence and an earlier
  confirmed reply-stop readback. The migration invokes it for the affected
  shape. It retains the observation, clears its false conflict, records an audit
  event and completes the corresponding operator task. Neither runtime can
  invoke the repair directly.
- Reply bodies are stored as inert text in `app.messages.body_text` by
  `record_reply_content`. HTML conversion is
  `packages/integrations/src/outreach/reply-content.ts`.
- Handoff: `reply_classification_handoffs` to the outbox to `accept-reply-v1`,
  which belongs to [triage.md](triage.md).

## Known gaps

- The reducer for spam complaints exists, and the provider source of a complaint
  observation is not implemented.
