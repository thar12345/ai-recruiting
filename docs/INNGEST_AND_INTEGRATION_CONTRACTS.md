# Provena OS Inngest and Integration Contracts

**Status:** Neutral workflow runtime, the B-owned generic dispatcher, and capability-specific A2/A3 dispatchers are implemented or registered at their documented boundary. Remaining provider activation, webhook inbox, Slack, and outreach-send contracts below are still targets.<br>
**Last updated:** September 17, 2026<br>
**Decisions:** [Slack topology](./adr/0004-slack-connect-topology.md), [outbox dispatch](./adr/0005-transactional-outbox-dispatch.md), and [bounded web document extraction](./adr/0007-bounded-web-document-extraction.md)

`reconcile-sending-v1` is registered on its five-minute/event schedule with its
durable cursor store and all three inbound, outbound and attribution provider
processors composed together when the Instantly key is configured. Concrete
bounded mail-page, outbound-attribution and read-only subscription processors
are wired into the canonical route. Its separate
database-only step recovers due pending Triage handoffs through SND-14's durable
generation contract. Before that handoff-recovery step it scans at most 25 durable enrollment
Stop/Resume liabilities inside the shared run budget, isolating a failed
candidate so later rows and history can still run. After history, and only while the same run budget
remains, two database-only Triage steps call Triage's own use cases: one
accepts at most 50 due reply handoffs from
`private.list_reply_handoffs_due_for_triage`, each in its own transaction, so
aged handoffs catch up without `pnpm triage:backfill`; the other requests
classification for at most 50 replies from
`private.list_replies_due_for_classification` (content arrived, or
`not_enabled` once `TRIAGE_CLASSIFIER_ENABLED=1` and the OpenAI key are both
present). Both check the run budget before every row and leave unreached rows
due, and a row that throws is counted and the rows behind it still proceed, so
a persistently failing handoff cannot halt catch-up. Both read only stored rows
and return counts only; a due list that cannot be read is logged as a flag and
never fails, retries or starves the Sending run. Without Triage in composition
both are no-ops. The former standalone recovery worker has been removed; the
five-minute reconciler is the sole scheduled owner. It also performs bounded
mapped-campaign drift/absence reads and provider-wide suppressed-lead discovery:
confirmed limit/window drift blocks release and appends Pause work, definite
absence holds instead of recreating, and an active suppressed lead receives a
fresh fenced Stop. With no Instantly key all provider ports remain unavailable
and it claims no history work.

Before each inbound, outbound or attribution page, the worker calls
`private.admit_sending_history_email_read` with the exact cursor claim. A
separate connection-scoped cursor retains at most twenty admission timestamps
in a rolling sixty-second window. PostgreSQL rechecks the lease and wall clock
after the shared-row lock; a refused admission makes no provider call and
preserves the scan. Reservations are not refunded after crashes. Provider
cooldowns apply across all three resources and Triage ambiguous-reply history,
and are rechecked at admission. The Triage wrapper derives the connection from
the exact send, validates its mailbox, thread, due state and run deadline, and
shares the same admission ledger. A separate connection-scoped resource stores
Triage 429 cooldowns monotonically; a late 429 remains recordable after the send
settles. Only worker wrappers are executable; the common budget helpers are
owner-only. Denial or 429 stops the Triage history pass without counting absence.
Numeric and HTTP-date Retry-After values remain provider guidance; missing or
invalid guidance uses a local sixty-second fallback. This bounds admission
across runs, not network arrival time or other clients using the same provider
account. Revision `20260916140000` requires a coordinated runtime upgrade to
prevent an older worker from bypassing the new admission command.

The same reconciler performs database-only final-send completion recovery in a
bounded batch of one hundred, even when the provider port is unavailable.
Completion requires confirmed, applied and attributed evidence for every exact
immutable step, an active enrollment without holds or a recorded reply, and an
eligible membership. Both lifecycle rows settle together at the actual final
send time. Reply processing supersedes an undispatched Resume; a possibly
dispatched Resume must reconcile and append a compensating Stop without clearing
reply or independent holds. Paid domain/mailbox order timeouts, server errors and
malformed success responses retain ambiguous intent for existing order readback
rather than certifying rejection and risking a duplicate purchase.

Outbound history commits stable resource evidence through a protected send
recovery command, under the reply writer's canonical ancestor lock order.
Historical ownership is revalidated after locking. Missing callbacks can thus
update first-contact and actual-day accounting; attribution still requires
the existing whole-page ambiguity guard and exact historical copy. A nearby
already-counted ID-less webhook leaves history unresolved until attribution,
and an ambiguous late ID-less callback near a counted poll remains pending.
Different stable resource IDs are not collapsed by time proximity. Exact-step
bounce-before-send creates its outbound message before recording the bounce;
a later send adopts that row without clearing the bounce or safety invalidation.

This document constrains future feature implementations. The separate workflow
deployable, signed registry, local Inngest tooling, PII-free canary, generic
outbox dispatcher, A2 Role Brain paths, and A3 Company Brain generation path
are checked.
Inline Company creation owns its request envelope and pending intent; only the
separate A3 dispatcher can claim and consume it. Role-sending setup and add-mailbox own their request envelopes and
pending intent; the generic dispatcher publishes them and
`provision-role-sending-v1` consumes them. Every other named business
event/function remains owned by the feature that introduces its database state
and user behavior.

`provena/role-sending.setup.requested.v1` and
`provena/role-sending.mailbox.requested.v1` are consumed with eight retries and
four-total/one-per-Role concurrency. The provisioner loads the order intent
through worker-only functions and refuses a mailbox count outside the ceiling
or a blank name before any provider call. It orders the Google done-for-you
domain and its mailboxes, or one extra mailbox, through the
`instantly_dfy_order` and `instantly_extra_accounts_order` provider effects
keyed on the outbox event. A redispatch therefore replays rather than reorders,
and a lost response is reconciled against the provider's order list. An accepted
order writes `provisioning` with its `dfy_domain` mapping; a terminal rejection
writes a closed-list `failure_code`; a retryable response waits sixty seconds
and becomes `provider_unavailable` after the retry budget; an ambiguous order
keeps its claim and raises an operator task. Without `INSTANTLY_API_KEY`, the
order fails closed as `provider_not_configured`. Both the provisioner and
reconciler fence provider calls with the worker-only provider-effect store over
`app.idempotency_records` (`private.claim_provider_effect`,
`complete_provider_effect`, `fail_provider_effect`,
`mark_provider_effect_ambiguous`, and `release_provider_effect`), which the
worker database handle binds to `ProviderIdempotencyPort`.

This document defines the durable-work and external-provider boundary. Inngest coordinates retries and waits; Supabase PostgreSQL remains the canonical source of truth.

## Runtime layout

```text
apps/workflows/src/
├── app/api/health/route.ts
├── app/api/ready/route.ts
├── app/api/inngest/route.ts
├── app/api/internal/sending-orders/route.ts
├── lib/
│   ├── bearer-token.ts
│   ├── enrichment-member-provider.ts
│   └── sending-infrastructure.ts
└── inngest/
    ├── a2-outbox-dispatcher.ts
    ├── client.ts
    ├── enrich-campaign-member.ts
    ├── enrich-publication.ts
    ├── enrichment-delivery.ts
    ├── enrichment-recovery.ts
    ├── enrichment-connection-probe.ts
    ├── generate-role-brain-diff.ts
    ├── generate-role-brain.ts
    ├── company-brain-outbox-dispatcher.ts
    ├── generate-company-brain.ts
    ├── infrastructure-canary.ts
    ├── outbox-dispatcher.ts
    ├── outbox-publisher.ts
    ├── provision-role-sending.ts
    ├── reconcile-provider.ts
    ├── reconcile-sending.ts
    └── refresh-company-brains.ts
```

`apps/workflows/src/app/api/inngest/route.ts` uses the Node.js runtime and exposes
`GET`, `POST`, and `PUT`. Each request validates the complete workflow runtime,
constructs the Inngest client, and delegates to `serve({ client, functions })`.
The 35 registered functions contain the triggerless PII-free canary, the
mutually exclusive generic, A2, and A3 dispatchers, the grounded Role Brain
generator and weekly-diff generator, the Company Brain generator,
`draft-campaign-copy-v1`,
`enrich-campaign-member-v1`, their SDK-registered failure handlers,
`enrich-publication-v1` without a failure handler,
the Company Brain refresh scheduler,
the merged inactive-campaign launch and ready-mailbox join workers, the release,
enrollment-control, webhook-processing and redaction workers,
`reconcile-provider-v1`, the complete registered `reconcile-sending-v1`,
`provision-role-sending-v1`,
`execute-provider-command-v1` and `renew-sending-days-v1` Sending workers, and
Triage's `accept-reply-v1`, `classify-reply-v1` and
`generate-message-draft-v1` with their failure handlers. The bounded exact-send
reply response-loss drill accepts staging and local-with-loopback-database
configuration only. It withholds unrelated sends, keeps expired selections
closed, and uses ordinary reconciliation; production rejects the selector. Their
SND-07 runner uses worker-only database doors and the reviewed Instantly
campaign adapter; missing provider configuration fails closed. Each provider
effect still requires its exact durable transition, current generation and
current-day authorization. Launch and Join emit their provider-command event
only after inactive creation; Pause, Resume and Resume-sends emit it with their
transition, with one idempotent event per transition. Inactive-create recovery
never issues another create. After an exhaustive unique Draft match, a mismatch
limited to the safe switches can authorize one corrective PATCH under a fresh
exact owner/effect fence, readiness check and applicable authority admission.
This includes omitted evergreen, tracking and unsubscribe-header flags: absence
is unknown, not false. The PATCH reasserts frozen copy and safe switches, and a
fresh read must match before confirmation. Failed authorization or uncertain
readback retains the original ambiguous create; historical read-only success
can still settle after mutable readiness changes. Renewal opens the
inbox-owned day ledger from one authoritative database timestamp and rotates
discovery through its own `sending_day_renewal` integration cursor, leaving
provider-observation freshness untouched. Pre-call and
post-call checks fence generation, lifecycle, review, holds, connection and the
exact policy window; stale or ambiguous evidence cannot project activation.
SND-20A supplies durable, default-empty capability-evidence, authorization and
revocation ledgers. Its worker-only current-authority read is content-free and
binds the exact provider connection/account, workspace and provider-credential
digest to recorded evidence. SND-20B adds append-only worker-only admission
before provider-mutating Campaign activation, leads add/enrollment and
individual lead Resume. The workflows composition derives the credential
SHA-256 digest from its loaded provider credential; the raw credential is not
persisted or carried through an event or job input. The database transaction
binds the exact current authority generation and unexpired evidence to the live
provider account connection, workspace and digest and fences the exact claimed
control owner and exact claimed provider effect. Under general policy,
create/update/configure, Pause/Stop, reads and reconciliation remain ungated.
Default composition supplies the unavailable admission port and fails closed
before any of the three provider mutations.
An exact definite retry revalidates the current control-owner and provider-
effect claim fences, then replays the same immutable admission without creating
new permission. Revocation blocks never-admitted effects; an ambiguous effect
continues through readback rather than requesting another admission.
A typed leads-add `not_dispatched` response takes a different, terminal path:
the exact control, effect, batch and untouched enrollments settle together, the
original ledger-day debit remains spent, and future obligations disappear.
Only a still-eligible membership on a strictly later authorized day may create
one lineage-linked successor batch. Its new batch UUID produces a new control,
provider-effect key and fresh SND-20B admission decision; the failed predecessor
is never reopened. A suppression winner remains blocked and its ordered Stop
must settle before later add work can pass the provider-control lane.
A prior-day active readback proves neither unattended expiry nor safe reopening,
so renewal returns a named proof-required block and allocates no provider
effect. Release remains separately gated, so registration is not by itself a
send path. Merging this checked boundary records no evidence or authorization,
deploys nothing, activates no hosted gate or provider credential, authorizes no
paid effect, performs no paid call and sends no email. Hosted
deployment/configuration, observed provider acceptance, explicit authorization
and the real staging send remain separate release actions. A committed
revocation prevents a future admission; it cannot cancel an effect already
admitted or in flight. The route builds the Instantly adapter from
`lib/sending-infrastructure.ts` once per request and hands the reconciler and
provisioner `null` when `INSTANTLY_API_KEY` is absent. `pnpm test:integration`
verifies that exact registry through the local Inngest server, invokes the
canary, proves one registered Role-sending setup row goes `pending → succeeded`
through the real generic dispatcher and on to the provisioner, which without a
key records the synthetic sending domain as
`failed`/`provider_not_configured`, and invokes the reconciler without a key to
prove it records the global connection as
`disconnected`/`provider_not_configured`. Deploy workflows assert the same IDs and trigger counts.
Deterministic tests compose the real A3 factories with a fake research port.
Production
selects the bounded A3 OpenAI port from workflows-only configuration; independent default-off gates otherwise keep the unavailable
sentinel. This deliberately small function list needs no separate registry
abstraction. A full-stack feature adds its consumer function when it introduces
the corresponding execution behavior.

The exact registered function IDs are:

- `infrastructure-canary`
- `dispatch-outbox-v1`
- `dispatch-a2-outbox-v1`
- `dispatch-a3-company-brain-outbox-v1`
- `generate-role-brain-v1` and `generate-role-brain-v1-failure`
- `generate-role-brain-diff-v1` and `generate-role-brain-diff-v1-failure`
- `generate-company-brain-v1` and `generate-company-brain-v1-failure`
- `enqueue-due-company-brain-refreshes-v1`
- `reconcile-provider-v1`
- `reconcile-sending-v1` (registered; controls, provider state, and complete history recover; bounded Triage intake, content-arrived, stuck reply-send and ambiguous reply-send hooks)
- `provision-role-sending-v1`
- `draft-campaign-copy-v1` and `draft-campaign-copy-v1-failure`
- `classify-reply-v1` and `classify-reply-v1-failure`
- `generate-message-draft-v1` and `generate-message-draft-v1-failure`
- `send-triage-reply-v1` and `send-triage-reply-v1-failure`
- `enrich-campaign-member-v1` and `enrich-campaign-member-v1-failure`
- `enrich-publication-v1`
- `launch-campaign-v1` and `launch-campaign-v1-failure`
- `join-ready-sending-mailboxes-v1`
- `release-sends-v1`
- `stop-enrollment-v1`
- `process-webhook-inbox-v1`
- `redact-webhook-payloads-v1`
- `redact-filtered-profile-snapshots-v1` (S1, PRO-300)
- `execute-provider-command-v1` and `execute-provider-command-v1-failure`
- `renew-sending-days-v1`
- `accept-reply-v1` and `accept-reply-v1-failure`
- `provision-slack-channel-v1` and `provision-slack-channel-v1-failure` (`provena/slack-channel.provision.requested.v1`)
- `invite-slack-channel-member-v1` and `invite-slack-channel-member-v1-failure` (`provena/slack-channel.invite.requested.v1`)
- `check-slack-channels-v1` (`provena/slack-channel.check.requested.v1` plus a five-minute cron)
- `process-slack-inbox-v1` (the shared `provena/webhook.process.requested.v1` wake plus a one-minute cron; claims only `provider = 'slack'` rows through the six-argument `claim_webhook_deliveries` overload)
- `sync-slack-threads-v1` (ten-minute cron; catches up selected card threads from their root through `conversations.replies`, with message and revision receipts)

This is a checked local/release contract, not evidence that these functions
were synced to a hosted environment, that enrichment capability
was enabled, or that a provider was called.

`apps/workflows/src/app/api/internal/sending-orders/route.ts` is the checked
internal route through which the web app asks whether a sending domain is
available and whether a whole order would be valid, without holding the
Instantly key. It accepts `POST` only, authenticates a `Bearer` token against
`INTERNAL_SERVICE_TOKEN` by comparing SHA-256 digests in constant time, caps the
body at 8 KiB, and validates the request and its own response against the
`@provena/contracts` sending-order schemas, which have no price field. Without
`INSTANTLY_API_KEY` it answers `unverified/not_configured`; a rate limit,
timeout, or other provider failure answers `unverified` rather than a product
outcome, and the worker re-checks at order time. The route performs no side
effect and logs only a correlation ID, mode, outcome, and status. The web app
calls it from one server-only client,
`apps/web/src/lib/workflows/sending-orders-client.ts`, which the Setup Sending
dialog's Server Actions use: once when the CPL leaves the domain field, and
once as a whole-order simulation before `private.setup_role_sending` writes. An
unreachable route is treated as `unverified`, so the order is still recorded.

## Typed event registry

Use Inngest SDK v4 `eventType()` with Zod runtime schemas. Event names use lowercase dot notation under the `provena/` namespace and end in `.v1`. Payload compatibility is explicit through the name suffix, SDK event version, and `schemaVersion`.

Every event extends this PII-minimized envelope:

```ts
const eventEnvelope = z.object({
  schemaVersion: z.literal(1),
  correlationId: z.string().uuid(),
  causationId: z.string().uuid().nullable(),
  outboxEventId: z.string().uuid().nullable(),
  companyId: z.string().uuid().nullable(),
  roleId: z.string().uuid().nullable(),
  candidacyId: z.string().uuid().nullable(),
  recordId: z.string().uuid(),
});
```

Events contain opaque durable IDs and non-sensitive control values only. They never contain a name, email, LinkedIn URL, transcript, JD text, message body, candidate profile, Slack message text, provider token, or raw webhook. A handler reloads authorized current state inside the step that uses it. Step names, inputs, outputs, and thrown errors follow the same rule because Inngest persists them.

Initial registry:

| Event name                                                 | `recordId` means                          | Consumer                    |
| ---------------------------------------------------------- | ----------------------------------------- | --------------------------- |
| `provena/outbox.scan.requested.v1`                         | requested Outbox Event or scan request ID | dispatcher                  |
| `provena/webhook.process.requested.v1`                     | Webhook Inbox row                         | inbox processor             |
| `provena/company-brain.generate.requested.v1`              | pending Company Brain `app.job_runs.id`   | brain generator             |
| `provena/role-brain.generate.requested.v1`                 | Role Brain generation request/AI run      | brain generator             |
| `provena/role-brain.diff.requested.v1`                     | Role Brain weekly-diff job                | brain diff generator        |
| `provena/campaign-copy.draft.requested.v1`                 | campaign copy draft `app.job_runs.id`     | `draft-campaign-copy-v1`    |
| `provena/sourcing-chat.turn.requested.v1`                  | sourcing chat turn `app.job_runs.id`      | `respond-sourcing-chat-v1`  |
| `provena/sourcing-run.requested.v1`                        | sourcing run `app.job_runs.id`            | `execute-sourcing-run-v1`   |
| `provena/sourcing-scan.requested.v1` (S2, PRO-301)         | checklist scan `app.job_runs.id`          | `execute-sourcing-scan-v1`  |
| `provena/sourcing-run.evaluation.requested.v1`             | sourcing run evaluation `app.job_runs.id` | `evaluate-sourcing-run-v1`  |
| `provena/sourcing-run.rescore.requested.v1` (S5a, PRO-303) | checklist rescore `app.job_runs.id`       | `rescore-sourcing-run-v1`   |
| `provena/publication.enrich.requested.v1`                  | Campaign Publication Batch                | enrichment workflow         |
| `provena/provider-command.execute.requested.v1`            | idempotent provider command               | provider command executor   |
| `provena/role-sending.setup.requested.v1`                  | sending domain                            | `provision-role-sending-v1` |
| `provena/role-sending.mailbox.requested.v1`                | sending inbox                             | `provision-role-sending-v1` |
| `provena/reply.classify.requested.v1`                      | Reply                                     | `accept-reply-v1`           |
| `provena/message-draft.generate.requested.v1`              | Message Draft job                         | `generate-message-draft-v1` |
| `provena/triage-classification.run.requested.v1`           | reply classification job                  | `classify-reply-v1`         |
| `provena/triage-reply.send.requested.v1`                   | Triage reply send                         | `send-triage-reply-v1`      |
| `provena/provider.reconcile.requested.v1`                  | Provider Connection/cursor                | `reconcile-provider-v1`     |
| `provena/sending.reconcile.requested.v1`                   | Provider Connection/cursor                | `reconcile-sending-v1`      |
| `provena/recovery.scan.requested.v1`                       | recovery scan record                      | stale-work recovery         |

Every live Outbox event type maps one-to-one to a registry entry in checked-in
code. Unknown event names or schema versions are dead-lettered with a safe
operator task; they are never guessed or silently discarded.

The three Triage event names above, `provena/triage-classification.run.requested.v1`,
`provena/message-draft.generate.requested.v1` and
`provena/triage-reply.send.requested.v1`, are registered version-1 contracts
pinned by TRI-01 ahead of their producers. Each carries the matched reply's
Company, Role and Candidacy identifiers and its durable outbox row, and is
published by the generic dispatcher in the interactive lane. Triage migrations
1, 2 and 3 are their producers: `request_reply_classification`,
`request_message_draft` and `request_triage_reply_send`. `classify-reply-v1`
consumes the classification event: one sensitive step claims the job, reloads
the thread inside the claim, calls the OpenAI Responses API with a strict
schema, `store: false`, no SDK retry, a thirty-second deadline and no tools, and
completes or fails the job; its failure handler waits out a live lease before
dead-lettering. The OpenAI adapter is selected only when the workflows-only
exact-`1` `TRIAGE_CLASSIFIER_ENABLED` gate and the shared key are both present,
and `accept-reply-v1` requests a classification under that same predicate, so a
gate without a key records `not_enabled` rather than queueing jobs; otherwise
every job fails closed as `configuration_unavailable`.
`generate-message-draft-v1` consumes the message draft event the same way: one
sensitive step claims the job, reloads the sources inside the claim -- the
profile snapshot and the candidate's messages for a note, the thread, the Role
Brain's selling points, the Company Brain's summary and the mailbox person for
a reply -- makes one strict Responses request under the same settings, and
completes or fails the job. A stale claim -- the thread closed, or its Role or
Company no longer live -- is cancelled by the claim with no provider call. A
submission note must pass `groundTriageSubmissionNote` and a candidate reply the
plain-text reply sanitiser and `groundTriageCandidateReply`; a grounding refusal
is recorded as `draft_grounding_refused`, sanitiser or schema rejection as
`message_draft_output_invalid`, and unverified proper nouns are recorded on the
job rather than refused. Concurrency is 4 total and 1 per Role, and the failure
handler waits out a live lease before dead-lettering. Drafting shares the
classifier's gate and key; otherwise every job fails closed as
`configuration_unavailable`. The message draft event's `recordId` is the
`app.message_draft_jobs` row, because the `app.message_drafts` row is written
only when the job completes; the reply send event's is the
`app.triage_reply_sends` row, and the send request is refused while the gate is
off. `send-triage-reply-v1` consumes it in one sensitive step that returns codes
only: `claim_triage_reply_send` re-checks suppression, the recipient and the
mailbox and returns the frozen text, mailbox person and Company; the worker
appends the closing `composeSenderClosing` builds and runs the
`instantly_email_reply` effect keyed on the send, whose one `emails.replyTo`
call (`{ eaccount, reply_to_uuid, subject, body: { text } }`, ten-second
deadline, no transport retry) is accepted, rejected with a closed code, or
ambiguous on a timeout, 408, 425, 5xx or unreadable 2xx. The effect's own
reconcile always answers indeterminate, so the executor can never read absent
and call again. Accepted records the outbound message; rejected settles
`failed`; ambiguous settles `ambiguous` and raises the operator task; a busy
claim retries after its lease. Concurrency is 4 total and 1 per send, retries
are 3, and the failure handler only logs, because without the claim token
nothing may settle or send. Three further steps in `reconcile-sending-v1`, after
the Triage hooks above and inside the same budget, never throw and log counts
only. The first calls `sweep_stuck_triage_reply_sends` for at most 50 sends and
is the one step the reply-send gates do not select: expiry and the
`triage_reply_send_stuck:<sendId>` task contact no provider, and without them a
send queued while only the web's gate is on stays queued for ever and its
candidacy's live key refuses every later reply. The second drives at most 50
sends from `list_triage_reply_sends_due` (queued or
with a lapsed claim) through the same claim, which settles a lapsed attempt
from its effect row; the third lists at most 50 ambiguous sends, reads each
mailbox's sent mail in the send's thread through `emails.list`, records the one
email whose thread, subject, normalised text and window match, and otherwise
counts a pass, which fails the send `provider_lost_no_evidence` on the second.
Every page first reserves shared Sending email-endpoint capacity. Admission
denial, an elapsed run deadline or 429 ends the pass; 429 guidance is persisted
for both lanes, even if the send settled meanwhile. A listing it cannot read to the end, more than one match, or a thread with no
provider identifier counts nothing. The worker, both steps and the adapter are
selected only when the exact-`1` `TRIAGE_REPLY_SEND_ENABLED` gate,
`INSTANTLY_PROVIDER_EXECUTION_ENABLED` and `INSTANTLY_API_KEY` are all present;
otherwise the worker claims nothing and the claim and ambiguity steps are
no-ops; the sweep runs regardless. The gate stays
off until the TRI-13 reply spike passes.

## Function policy

Every function has a stable ID, explicit trigger, owner lane, retry count, concurrency policy, and idempotency test. Initial limits are conservative and changed only from provider measurements:

| Function ID                                       | Trigger                                             | Lane        | Retries | Initial concurrency                  |
| ------------------------------------------------- | --------------------------------------------------- | ----------- | ------- | ------------------------------------ |
| `dispatch-outbox-v1` (live)                       | scan event plus `*/1 * * * *` cron                  | recovery    | 8       | 1 per environment                    |
| `dispatch-a2-outbox-v1` (live)                    | scan event plus `*/1 * * * *` cron                  | recovery    | 8       | 1 per environment                    |
| `dispatch-a3-company-brain-outbox-v1` (live)      | scan event plus `*/1 * * * *` cron                  | recovery    | 8       | 1 per environment                    |
| `enqueue-due-company-brain-refreshes-v1` (live)   | daily `17 2 * * *` cron                             | recovery    | 5       | 1 per environment                    |
| `process-webhook-inbox-v1`                        | webhook-process event plus one-minute recovery scan | interactive | 8       | 4 total (global, not per connection) |
| `redact-webhook-payloads-v1`                      | hourly at minute 17                                 | recovery    | 5       | 1 per environment                    |
| `redact-filtered-profile-snapshots-v1` (live, S1) | hourly at minute 23                                 | recovery    | 5       | 1 per environment                    |
| `generate-company-brain-v1`                       | Company Brain event                                 | bulk        | 5       | 2 total; 1 per Company               |
| `generate-role-brain-v1`                          | Role Brain event                                    | bulk        | 5       | 4 total; 1 per Role                  |
| `generate-role-brain-diff-v1`                     | Role Brain weekly-diff event                        | bulk        | 5       | 4 total; 1 per Role                  |
| `draft-campaign-copy-v1` (live)                   | campaign copy draft event                           | bulk        | 5       | 4 total; 1 per Role                  |
| `respond-sourcing-chat-v1` (live)                 | sourcing chat turn event                            | interactive | 2       | 4 total; 1 per Role                  |
| `execute-sourcing-run-v1` (live)                  | sourcing run event                                  | bulk        | 0       | 2 total; 1 per Role                  |
| `execute-sourcing-scan-v1` (live, S2, PRO-301)    | checklist scan event                                | bulk        | 3       | 2 total; 1 per Role                  |
| `evaluate-sourcing-run-v1` (live)                 | sourcing run evaluation event                       | bulk        | 3       | 2 total; 1 per Role                  |
| `rescore-sourcing-run-v1` (live, S5a, PRO-303)    | checklist rescore event                             | bulk        | 3       | 2 total; 1 per Role                  |
| `enrich-campaign-member-v1` (registered)          | strict child-delivery event                         | integration | 5       | 2 total; 1 per work item             |
| `enrich-publication-v1` (registered)              | strict publication event                            | integration | 2       | 2 total; 1 per Role                  |
| `execute-provider-command-v1`                     | provider command event                              | interactive | 8       | 4 total; 1 per Role                  |
| `renew-sending-days-v1`                           | `*/15 * * * *` cron                                 | integration | 8       | 1 per environment                    |
| `accept-reply-v1` (registered)                    | Reply handoff event                                 | interactive | 5       | 10 total; 1 per reply                |
| `classify-reply-v1` (registered)                  | Triage classification event                         | interactive | 5       | 4 total; 2 per Company               |
| `generate-message-draft-v1` (registered)          | Message Draft event                                 | interactive | 5       | 4 total; 1 per Role                  |
| `send-triage-reply-v1` (registered)               | Triage reply send event                             | interactive | 3       | 4 total; 1 per send                  |
| `provision-role-sending-v1` (live)                | role-sending setup and mailbox events               | interactive | 8       | 4 total; 1 per Role                  |
| `reconcile-provider-v1` (live)                    | reconcile event plus `*/15 * * * *` cron            | integration | 8       | 1 per environment                    |
| `reconcile-sending-v1` (registered)               | Sending reconcile event plus `*/5 * * * *` cron     | integration | 3       | 1 per environment                    |
| `recover-stale-work-v1`                           | 5-minute cron                                       | recovery    | 5       | 1 per environment                    |

`respond-sourcing-chat-v1` has two Inngest retries for transient provider and
worker failures. Each retry reclaims the same durable job under a fresh
180-second fence; a failed attempt returns the job to pending before the next
claim. A recorded retryable provider failure emits a content-free structured
log with its provider code. Nonretryable provider refusals and invalid output
still settle directly.
There is no scheduled recovery sweep for a stuck sourcing chat turn; instead,
`private.request_sourcing_chat_turn` dead-letters a job whose lease expired, or
that sat unclaimed for longer than one lease horizon, the next time the Member
tries to send another message on that Role. The failure handler dead-letters
only after the retry budget and leaves a live claim owned by another delivery
alone. The AI run retains the last recorded provider error while the chat turn
reports `workflow_retries_exhausted`. The Sourcing tab polls for up to eight
visible minutes so a successful later attempt appears without a manual
refresh.

`respond-sourcing-chat-v1`'s agent adapter (`packages/integrations/src/sourcing-chat/openai-sourcing-chat.ts`,
F4/PRO-254) is selected only when the shared `OPENAI_API_KEY` is configured; a
missing key selects `unavailableSourcingChatAgent` and the turn fails closed as
`configuration_unavailable` with nothing spent. F4 shipped with no tools on
purpose; F8 (PRO-258) added the first one, `resolve`, F9 (PRO-259) added the
second, `preview_people`, F10 (PRO-260) added the third, `explore_values`, F11
(PRO-261) added the fourth, `find_companies`, F12 (PRO-262) added the fifth
and last, OpenAI's own built-in `web_search`, and the adapter still owns only
two request shapes (tool-free and tool-loop).
**Tool-free** (`request.tools === null`, when no tool port is
configured): one strict, unstored (`store: false`), SDK-unretried
(`maxRetries: 0`) OpenAI Responses call with a sixty-second deadline. Its
first request retains F4's plain-string body with no `tools`, `tool_choice`,
`parallel_tool_calls` or `include`. A failed envelope or a parsed answer that
the application validator rejects can receive one further tool-free repair
request under the same 180-second claim lease.
**Tool loop** (any tool port is configured): `input` becomes an item array
so every round can replay the original user item plus every prior round's
`reasoning`, `function_call` and (F12, PRO-262) `web_search_call` output
items verbatim (`include: ["reasoning.encrypted_content"]` is what keeps a
reasoning item replayable), plus one `function_call_output` per `call_id`
the executor answered; `tools` now carries zero to four function entries --
`resolve`, `preview_people`, `explore_values`, `find_companies`, any subset
-- and every function-call item's `name` is carried into the call the
executor routes by. F12 (PRO-262) adds a fifth, non-function entry: per
round, whenever `tools.hostedWebSearch?.remainingCalls()` is positive, the
adapter appends OpenAI's own `{ external_web_access: true, type:
"web_search" }` built-in tool (the same entry `openai-company-brain.ts`
sends), widens `include` to add `web_search_call.action.sources`, and sets
`max_tool_calls` to that remaining count for the round -- OpenAI's
`max_tool_calls` bounds only built-in tool calls, never function calls, so a
round offering no search sends a body byte-identical to F11's own. A
built-in call never reaches the executor's `executeRound`: the adapter
collects each response's `web_search_call` items itself (counting
only those with `status: "completed"`; a search the provider did not finish, one attempted past
`max_tool_calls` or one that failed, is ignored and replayed as it came, PRO-322), reads
`action.sources[].url` only for `action.type === "search"` calls
(`open_page`/`find` contribute none, mirroring `openai-company-brain.ts`'s
own `consultedSources` rule), and hands them to
`tools.recordHostedRound`, whose `stale` outcome fails the round exactly
like a stale `executeRound`. A response that searched but returned no
`function_call` still takes the existing final-answer path, since the
built-in search already ran inside the model's own reasoning before it
produced final output. A final answer with malformed JSON, an invalid
envelope or an application-rejected spec gets at most one repair request if
the 120-second turn deadline has at least twenty seconds left. A refusal,
provider failure or tool protocol violation is not repaired. The adapter
owns only the round mechanics --
`max_tool_calls`, up to four tool rounds before a forced final round with
`tool_choice: "none"` (also forced early when the executor's own per-turn
caps are hit or fewer than forty-five seconds remain of the 120-second
overall deadline), and summing usage across rounds -- and never the rules a
round must obey, which live in
`packages/application/src/sourcing-chat-tools.ts`'s `createSourcingChatToolExecutor`
(strict per-tool argument validation, the per-turn call/query caps -- an
`explore_values` call spends one of each, same as one `resolve` query, while
`find_companies` spends one of the eight calls and none of the twenty-five
queries -- plus `preview_people`'s own three-per-turn preview cap and
`find_companies`' own one-per-turn cap, admission through the worker-only
`private.admit_sourcing_chat_lookup` (widened with a third endpoint,
`search`, reused as-is by `explore_values` under the existing `autocomplete`
endpoint and by `find_companies` under this same `search` endpoint), one
`looking_up`/`exploring_values`/`finding_companies`/`previewing_people`
progress write per round through the worker-only
`private.record_sourcing_chat_turn_progress` (which now also persists a
monotonic `credits_used_milli` total every round), the turn's own grounded
company-id set, and the last successful preview's compiled filters and
samples). F12 (PRO-262) adds `hostedWebSearch.remainingCalls()` (the lesser
of a two-search-per-turn cap and the shared eight-call cap, offered only
when `resolve` is configured) and `recordHostedRound`, the adapter's own
entry point for a hosted round: it adds to the shared `tool_call_count`
(clamped at eight), normalizes each consulted source through
`normalizePublicSourceUrl` (`packages/domain`, extracted from
`company-brain.ts` and re-exported there under its original
`normalizeCompanyBrainSourceUrl` name), dedupes and caps them at ten, and
writes progress under the existing `drafting_filters` label -- an owner
decision against a sixth label, since a search is invisible to the worker
until it settles. Round progress precedence when a round mixes tools is `looking_up`

> `exploring_values` > `finding_companies` > `previewing_people`. Both paths
> carry the field catalog
> and the prompt template
> from the claim's stored `ai_prompt_versions` row, and the Role title,
> Company name, both Brains' source lines, the current spec, up to ten prior
> succeeded turns and the newest message as one `untrustedRequest` JSON
> object, in that key order; a tool result the executor returns is
> independently wrapped `{"untrustedToolResult": …}` before the model ever
> sees it, and never crosses into an event, a step result or a log either way.
> The raw JSON envelope is validated against `sourcingChatTurnOutputSchema`
> before the adapter returns it; a refusal content part maps to
> `provider_refused`, a truncated response to a retryable
> `provider_unavailable`, a forced-final round that still returns a
> `function_call` and unparsable or envelope-invalid output all map to
> `sourcing_chat_output_invalid` -- the same terminal code `runSourcingChatTurn`
> also uses when the closed `sourcingSearchSpecSchema` rejects a non-null spec,
> when a returned `companyIds` entry is neither already in the base spec nor
> among the ids this turn's own resolve or find_companies calls grounded, or
> when the spec fails
> to compile through `compileSourcingSearch`. A tool-grounded id's parallel
> display value is overwritten with the tool's own canonical name before the
> spec is ever persisted. A `null` spec is a valid, non-failing answer: a
> first-turn clarifying question that settles the turn without changing the
> stored strategy. `createSourcingChatResolve`
> (`apps/workflows/src/lib/sourcing-chat-resolve.ts`) is the one anti-corruption
> composition of the two Crust adapters `resolve` calls --
> `packages/integrations/src/crust/company-identify.ts` (`POST
/company/identify`, batched, a 0.8 confidence floor) and
> `search-autocomplete.ts` (`POST /person/search/autocomplete` and `POST
/company/search/autocomplete`, one query per call, `location` fanning out to
> three labelled calls) -- selected only when the existing `CRUSTDATA_API_KEY`
> is configured, with no separate execution flag, and `unavailableSourcingResolve`
> otherwise, which is also what selects the tool-free request path.

`createSourcingChatPreview` (`apps/workflows/src/lib/sourcing-chat-preview.ts`,
F9, PRO-259) is the one implementation of `preview_people`'s port: it joins
the F1 compiler's filter/sort tree with the fixed V1 Crust field projection
and calls the same professional-search port F6 uses, selected only when the
existing `CRUSTDATA_API_KEY` is configured -- no separate execution flag --
and `unavailableSourcingPeoplePreview` otherwise. The Crust professional-search
contract (`packages/integrations/src/crust/professional-search-contract.ts`)
now also parses the provider's `remarks` and `total_count_relation`, corrected
against one owner-authorized, bounded probe
(`packages/integrations/test/fixtures/crust/preview-people.ts`, one impossible
filter set and one ordinary limit-1 search): `remarks` is a bounded array of
diagnostic objects (`code`, optional `path`/`hint`/`matchesWithout`, `message`),
not the array of plain strings an earlier plan assumed, and an oversized or
ill-typed entry is dropped rather than failing an otherwise-valid response,
since the shape was observed through the vendor's own MCP wrapper rather than
this adapter calling `POST /person/search` directly. `previewPeople` is issued
at most once per call and never retried; every call whether accepted, failed
or ambiguous reports its own `creditsUsedMilli`, added to the turn's running
total only when known.

`createSourcingChatExplore` (`apps/workflows/src/lib/sourcing-chat-explore.ts`,
F10, PRO-260) is the one implementation of `explore_values`'s port: it maps the
tool's field key to the field catalog's own `providerPath` and calls
`search-autocomplete.ts`'s new `explore` entry point, selected only when the
existing `CRUSTDATA_API_KEY` is configured -- no separate execution flag --
and `unavailableSourcingExploreValues` otherwise, which is also what selects
the tool-free request path alongside the other two sentinels. `explore` shares
`suggest`'s HTTP dispatch helper but its own request shape: limit 25 (not 10)
and an empty `query` is legal, unlike `suggest`'s non-empty requirement,
because that is exactly what asks the account for a field's most common
values by frequency rather than a name match. A field outside the account's
allowlist answers the provider's own 400 as `provider_invalid_request`, mapped
by the adapter to the port's `rejected` outcome (a readable tool status);
every other failure -- auth, credits, rate limit, timeout, malformed response,
not configured -- maps to `unavailable`. The tool executor never reaches this
port at all for a field outside `sourcingExplorableFieldKeys`: that refusal is
a closed, catalog-tested allowlist check in
`packages/application/src/sourcing-chat-tools.ts`, before any admission or
provider call.

`createSourcingChatFindCompanies` (`apps/workflows/src/lib/sourcing-chat-find-companies.ts`,
F11, PRO-261) is the one implementation of `find_companies`' port: it adapts
the pre-existing, already-tested `createCrustCompanyCohortSearch` Company
Search adapter (recovered from the deleted A5 Strategy lane and exported
through `packages/integrations/src/crust/index.ts` for the first time this
feature), joining `packages/application/src/sourcing-company-search-compiler.ts`'s
compiled filter/sort tree with a fixed seven-field projection, selected only
when the existing `CRUSTDATA_API_KEY` is configured -- no separate execution
flag -- and `unavailableSourcingFindCompanies` otherwise, which is also what
selects the tool-free request path alongside the other three sentinels.
`findCompanies` is issued at most once per call and never retried; every
call whether accepted, failed or ambiguous reports its own
`creditsUsedMilli`, added to the turn's running total only when known. The
adapter maps basis-point growth figures back to percent and drops a
provider row with no name, since a nameless company cannot ground a spec's
`companyIds` or be shown to the Member as a removable chip; a non-acquired
company's `revenue.acquisition_status` observed as an empty string on the
live account is already mapped to `null` by the shared adapter's existing
`token()` projection, proven by a regression test rather than newly fixed.
Because this adapter never sends a tool's `description` on the wire,
`openai-sourcing-chat.ts`'s `chatInput()` embeds
`renderSourcingCompanyFieldCatalogPrompt()`'s rendered text once per turn,
beside (not inside) `untrustedRequest`, only when `find_companies` is
offered this round -- the one exception to every other value in that object
being a Brain, turn or user value, since the catalog is this repository's
own trusted reference text.

F12's (PRO-262) `web_search` needs no adapter of its own: it rides on the
same `resolve` port's own availability, with no separate composition file,
port or execution flag -- `apps/workflows/src/app/api/inngest/route.ts`
composes `createRespondSourcingChat` exactly as F8-F11 left it, and
`createSourcingChatToolExecutor` builds `hostedWebSearch`/`recordHostedRound`
whenever `resolve !== unavailableSourcingResolve`. Every company name a
search yields must still be confirmed by `resolve` before it can ground a
filter or a `company_set` ranking criterion's `companyIds`: the existing
grounding guard in `runSourcingChatTurn` needs no change of its own, since
it already refuses any id neither the base spec nor this turn's own tool
results (now including `web_search`'s own grounded set, threaded through
the same `groundedCompanies` map `resolve` and `find_companies` populate)
confirmed -- an unresolved name is named in the reply, never dropped or
guessed. `packages/testkit/src/sourcing-chat-fakes.ts`'s `searches_web`
scenario and `apps/workflows/testkit/verify-sourcing-chat-integration.ts`'s
matching scenario exercise the whole path against the real worker and
database with a fake `resolve` port; `scripts/local/sourcing-chat-eval-record.ts`
needs no new composition either, since its own executor construction already
passes the local `resolve` port through unchanged.

`execute-sourcing-run-v1` (F6, PRO-256) is a second `retries: 0` exception,
for the same reason: `private.claim_sourcing_run` never reclaims an expired
`processing` job, so the whole claim-search-persist-complete attempt sits in
one `step.run` and a retried invocation could never re-run without risking a
second paid Crust `POST /person/search` call for the same run. A job that
never reaches the function at all -- the outbox publish failed, or the worker
was down -- is recovered lazily the next time a Member requests a run:
`request_sourcing_run` finds and terminalizes a stale `queued`/`pending` run
for the Role before starting a new one, inside the same transaction. A job
that _does_ reach the function and throws is a narrower case: `runSourcingRun`
returns `incomplete` only when the search already ran but a chunk write or the
completion call found a stale or expired lease, and throwing that is the only
path that invokes `onFailure`, which dead-letters the run through
`private.dead_letter_sourcing_run` -- retried after the fenced lease exactly
as `respond-sourcing-chat-v1`'s failure handler is -- rather than attempting a
second search. Every other outcome, including one the claim itself already
settled (`abandoned`, `busy`, `already_settled`, `not_found`, `rate_limited`),
returns normally and writes nothing further.

`execute-sourcing-scan-v1` (S2, PRO-301) is the checklist counterpart: a
checklist strategy version's `request_sourcing_run` (11-arg overload) always
writes this job type instead, never `execute-sourcing-run-v1`, which keeps
serving a legacy version's single bounded request byte-for-byte. Because forty
pages at up to 30 seconds each cannot fit inside one Vercel/Inngest
invocation (`route.ts`'s `maxDuration = 300`, the client's `checkpointing.
maxRuntime = "240s"`), the function loops one `scan-page-${ordinal}` step per
page instead of one step for the whole run, and runs with `retries: 3`
because a step that crashes mid-page must be safely retried without
re-issuing that page's paid call -- `claim_sourcing_run_page`'s own resume
matrix (a still-`claimed` page is re-fenced and reissued; a `dispatched` one
is settled ambiguous and the run failed) is what makes that retry safe, not
Inngest's own step memoization. `SourcingRunSearchRequest.cursor` (S2) carries
the provider's own opaque `next_cursor` from the prior page's accepted
`nextCursor`, forwarded only when non-null; `SourcingRunSearchOutcome`'s
`accepted` case gained `nextCursor`, `cursorState`
(`more_available`/`provider_exhausted`/`unreported`) and `totalCount` so the
scan can decide `pool_exhausted` without a second call. A `waiting` claim
outcome (the shared 30 rpm token-rate gate is momentarily held) is not a
failure: the step `sleepUntil`s the gate's own reported `nextEligibleAt` and
retries the same page, at most five times and never past a ten-minute
horizon; beyond either bound the worker calls `dead_letter_sourcing_scan`
itself as `provider_rate_limited` (waiting out the job's own live lease first,
exactly as `onFailure` does) and returns `failed`, with no throw and no retry
spent, rather than risking a very late or out-of-turn provider call. Every other claim/page outcome maps
onto a closed worker status (`continue`, `completed`, `failed`, `busy`,
`already_settled`, `not_found`, `role_inactive`) that crosses the step
boundary as identifiers and counts only, never a profile or filter value.

`runSourcingScanPage` (S3, PRO-302) gained an optional fourth argument, the
company-facts ports `route.ts` composes once per job: between normalizing a
page's rows and evaluating the checklist, a spec carrying an
`employer_definition` requirement or an `employer_growth` preference calls
`ensureCompanyFacts` (`packages/application/src/sourcing-company-facts.ts`)
against a 120-second phase deadline comfortably inside the page's own 180-second
lease. Phase 1 fetches a cheap `/company/search`-by-id snapshot for every
distinct employer the spec's `employer_definition` quantifiers or
`employer_growth` preference can read on the rows that still need facts
(`collectSnapshotCompanyIds`, PRO-324; skipping any already fresh within 30
days);
phase 2 fetches the expensive `/company/enrich` weekly headcount history only
for the companies `planCompanyHistoryNeeds` names as deciding a
`while_there`-measured definition, capped at 100 per run and 25 per page. Both
phases admit each provider batch through the same shared account-wide
token-rate gate `admit_sourcing_chat_lookup` fences, widened with the
`company_search`/`company_enrich` endpoints; a `waiting` admission sleeps
in-process (never a worker step) for at most 8 seconds per wait, inside the
phase deadline. Credits exhausted or an unentitled account stop the phase for
that page -- the affected rows read `unverified` or fall back to today's
snapshot growth (S3-3) rather than failing the page. Spent company credits are
recorded on the page and run through the separate
`private.record_company_credits_used` door once `ensureCompanyFacts` returns,
never through `settle_sourcing_run_page` itself. A spec with neither construct
makes zero company-facts calls even when the ports are wired in; the legacy
`execute-sourcing-run-v1` path never wires them at all.
`apps/workflows/src/lib/sourcing-company-facts.ts` composes the two real Crust
adapters (`company-search-by-ids.ts`, `company-enrich.ts`, both `packages/
integrations/src/crust/`) behind the existing `CRUSTDATA_API_KEY`, with no
separate execution flag, following `sourcing-run-search.ts`'s own precedent.

`evaluate-sourcing-run-v1` (F13, PRO-263) is the second function
`private.complete_sourcing_run` can enqueue: when the pinned version carries a
judgement ranking criterion and at least one eligible row exists, the run
moves to `evaluating` instead of completing, and this function scores the
eligible rows in bounded batches of twenty-five, waves of four concurrently.
Unlike `execute-sourcing-run-v1`, it runs with `retries: 3`, because every
provider call and its own bounded local retries happen entirely inside one
`score-judgement-batch-${i}` step (`runSourcingJudgementBatchWithRetries`) --
that step never throws for an expected outcome, so the function-level retry
budget exists only to recover a genuine crash in the `begin-judgement` or
`finalize-judgement` steps, and Inngest's own step memoization means a batch
that already scored is never re-billed on such a retry. A batch settling
unscored for `configuration_unavailable` or `provider_credits_exhausted`
short-circuits the remaining batches in the same run, since spending more
provider calls would almost certainly fail identically; every other
non-retryable failure (a refusal, invalid output) just leaves that one
batch's rows on their F7 code score, readable as "not fully scored".
`onFailure` calls `private.finalize_sourcing_run_evaluation` directly --
whatever batches already scored are already paid for and persisted, so a
retries-exhausted evaluation completes the run rather than leaving it stuck.
The same door is what `request_sourcing_run`'s own lazy recovery calls for an
evaluation job with no heartbeat for one lease horizon.
`createOpenAISourcingProfileJudge`
(`packages/integrations/src/sourcing-judgement/openai-sourcing-profile-judge.ts`)
is the provider adapter, selected only when the shared `OPENAI_API_KEY` is
configured, with no separate execution flag; `unavailableSourcingProfileJudge`
otherwise fails every batch closed as `configuration_unavailable`.

`rescore-sourcing-run-v1` (S5a, PRO-303) is
`private.save_sourcing_checklist_tuning`'s own worker: unlike every other
sourcing worker here, it calls no provider port at all by construction --
`createRescoreSourcingRun`'s factory takes only `(inngest, database,
companyFacts?)`, and its one sensitive operation,
`runSourcingChecklistRescoreBatch`, reads a cached company fact through
`CompanyFactsStorePort.loadCompanyFacts` alone, never `ensureCompanyFacts`.
`begin-rescore` claims the run once through `claim_sourcing_rescore` (a
single job-level `claim_token`/180-second lease every later step reuses,
unlike `execute-sourcing-scan-v1`'s own per-page claims, because this claim
is per-run rather than per-page); one `rescore-batch-${i}` step per hundred
parent rows then loads, evaluates and persists that batch through
`load_sourcing_rescore_batch`/`persist_sourcing_rescore_chunk`; a `stale`
persist result (the claim's lease lapsed) stops the loop without completing,
leaving the run to `onFailure` or a later request's lazy recovery; otherwise
`complete-rescore` settles it through `complete_sourcing_rescore`. `retries:
3` is safe here for the same reason `evaluate-sourcing-run-v1`'s is: every
step is database-only, so a genuine crash mid-step can retry without
spending anything twice, and `persist_sourcing_rescore_chunk`'s own
idempotency (per `sourcing_run_id`/`carried_from_result_id` and per batch
row) means a batch that already persisted is never re-applied. `onFailure`
dead-letters through the same busy-wait-the-lease pattern
`execute-sourcing-scan-v1` established (`settleSourcingChecklistRescoreFailure`
mirrors `settleSourcingScanFailure`), since a still-live claim must be waited
out rather than raced.

`createSourcingRunSearch` (`apps/workflows/src/lib/sourcing-run-search.ts`) is
the search adapter: it joins the F1 compiler's filter/sort tree with the fixed
V1 Crust field projection and calls the real professional-search port,
selected only when the existing `CRUSTDATA_API_KEY` is configured -- F6 has no
separate execution flag -- and `unavailableSourcingRunSearch` otherwise, which
fails every run closed as `configuration_unavailable`. Returned profiles cross
an allow-list normalizer (`normalizeSourcingSearchRows` in
`packages/application/src/sourcing-run-normalizer.ts`) before they ever reach
`private.persist_sourcing_run_chunk`, so an unsolicited contact field the
provider returns in its response is dropped rather than persisted.

`process-webhook-inbox-v1` is the exception to the keyed pattern above, and
deliberately so. Its claim is scan-shaped — `claim(batchSize, leaseSeconds)`
returns whatever is due on any connection — and its one-minute recovery cron
invokes it with no connection in hand, so a per-connection key would bound the
event-triggered path while the scan walked straight past it. The bound is
therefore global. Connection identifiers still travel in the envelope and are
still validated for scope; they are not a concurrency key.

When the SDK supports two concurrency clauses, enforce both the total and keyed value. When a third ordering constraint is needed, use database claims/aggregate versions—not an in-memory mutex. Bulk work never shares a concurrency key with interactive Slack/Triage work.

### Retry classification

- Zod validation, unsupported schema version, suppression/gate failure, revoked authorization, and known permanent provider rejection are non-retryable and create an operator-safe terminal result.
- HTTP `429` and explicit provider reset times use retry-after semantics. Crust sends `x-ratelimit-reset` on every answer while requests remain, so a Crust adapter reports that reset as a cooldown only when `x-ratelimit-remaining` is 0, missing or malformed, or the answer is a `429` (PRO-187).
- timeouts, `408`, most `5xx`, connection resets, and lease conflicts are retryable.
- `401`/`403` is retryable once only when credential refresh exists; otherwise mark the Provider Connection degraded/revoked and create an operator task.
- `409` is reconciled against provider state before retrying.
- unknown errors retry only behind an idempotent step and alert after the retry budget.

Initial Role Brain extraction is additionally fenced by a 120-second database lease and opaque claim token carried through claim, completion, and failure.
Retryable Inngest executions may reclaim the same pending logical job only after
the prior fenced failure returns. A newer transcript retires unclaimed work
without a provider call. An expired processing claim is never reset in place:
the protected Member request retires it and creates one lineage-linked successor,
up to six recovery generations. The read projection exposes superseded and
expired attempts as controlled retry states before that atomic recovery write.

The weekly Role Brain diff worker also sends one foreground, non-streaming,
non-stored request with disabled truncation. Its provider projection removes
unsupported `uniqueItems` while the immutable prompt pin and runtime duplicate
checks remain unchanged. Generation can persist only reviewable proposals; it
cannot decide, apply, approve, or move a Brain pointer. If the base changes after
claim, completion marks the change set stale and cannot persist proposals. Its
claimed Job and AI Run recovery remains the explicit A07a boundary.

Every provider call has an `AbortSignal` and explicit timeout. Initial HTTP timeouts are 10 seconds for interactive provider calls and 30 seconds for search/AI requests; longer operations must be asynchronous provider jobs or separate durable steps.

## Transactional outbox dispatcher

Business commands write `app.outbox_events` in the same transaction as projections/events. A web Server Action/Route Handler schedules `inngest.send(provena/outbox.scan.requested.v1)` with Next.js `after()` only after commit; workflow code performs the equivalent post-transaction send in a separate step. This is a latency optimization only and `after()` must never contain the business effect itself.

The dispatcher `dispatch-outbox-v1` (`apps/workflows/src/inngest/outbox-dispatcher.ts`) also runs every minute with `concurrency: 1` and eight retries. Its scan trigger carries no event schema: the function reads PostgreSQL rather than the wake payload, and a schema there would make a manual invocation (`inngest api invoke-function provena-workflows dispatch-outbox-v1 --data '{}'`) fail validation. Inside its single `dispatch-outbox-batch` step it loops over batches until a claim returns no rows or 200 seconds have elapsed, whichever comes first, so a run finishes inside the client's 240-second checkpoint limit and the lease; the next minute's cron takes whatever remains. Each batch:

1. calls `private.claim_outbox_events(batch_size => 50, lease_seconds => 300, worker_id, claim_token, dispatchable_event_types => outboxEventNames)`, the five-argument claim; the caller passes the registry's names from `@provena/contracts`, the database adapter and the function validate the list as a non-empty set of distinct `provena/<name>.vN` names, and only rows whose `event_type` is on it are claimed;
2. validates each stored `event_type`, `schema_version`, and ID-only payload with the event registry;
3. sends each event using the Outbox UUID as the external event ID;
4. calls `private.mark_outbox_published(id, claim_token, inngest_event_id)` only after acceptance;
5. calls `private.fail_outbox_event(...)` with a redacted failure class when publication fails;
6. releases/reclaims the five-minute lease and schedules failed publication attempts after 5 seconds, 30 seconds, 2 minutes, 10 minutes, 30 minutes, 2 hours, and 6 hours, with deterministic +/-20% jitter derived from the Outbox UUID;
7. after the eighth failed publication attempt or 24 hours since first eligibility—whichever arrives first—marks the row dead-letter and creates an `operator_tasks` row.

The dispatcher marks publication per row, never per batch, and logs one sanitized line per row (`outbox_event_id`, `event_name`, `outcome`, `error_code`) plus a count summary as the step result; payload contents are never logged. A database failure surfaces as `outbox_dispatch_failed` with the cause attached so Inngest retries the step. If Inngest accepted an event but the database acknowledgment failed, the event is sent again; the consumer's idempotency record makes the duplicate harmless. Use the Outbox UUID as the Inngest event ID and benefit from Inngest's 24-hour event-ID deduplication, but never treat that time-bounded platform dedupe as authoritative—database idempotency remains permanent for the effect's required retention.

The A3 Company path is a separate capability-specific dispatcher. Its
application/database port exposes no event-name argument and its SQL pins the
single Company event again on claim, mark, and failure. It first recovers
expired two-minute generation leases and ten-minute published-but-unregistered
starts, then applies the same per-row publication discipline through the
Company-only functions. A Company row older than 24 hours atomically
dead-letters the row, fails its exact pending job, and opens a content-free
operator task. New Company work carries a null `causationId`; manual initial or
refresh retries and both execution/start recovery paths carry the preceding
outbox UUID. The shared Company envelope accepts exactly those UUID-or-null
values while keeping Role/Candidacy IDs null and rejecting extra payload keys.
The checked production composition registers the bounded research adapter.
`enqueue-due-company-brain-refreshes-v1` runs daily at 02:17 UTC with concurrency
one and calls only the bounded database enqueue function. The ordinary minute
dispatcher later publishes those committed IDs-only intents; the scheduler
never invokes OpenAI directly.

Alert thresholds: oldest eligible unpublished row over 2 minutes, over 100 eligible rows, any interactive row over 1 minute, or any dead letter.

## Webhook inbox

Inbound HTTP routes do only verification and durable acceptance:

1. read exact raw bytes once and reject oversized bodies before JSON parsing;
2. compare the configured static bearer in constant time; Instantly supplies no HMAC or usable replay timestamp;
3. derive the stable content ID from the observed immutable envelope fields and retain a separate raw-body checksum;
4. call `private.accept_webhook_event(...)` using the workflows worker database role;
5. commit the raw artifact reference/minimal envelope and enqueue an Outbox event in one database command;
6. acknowledge with the provider-required response;
7. schedule a best-effort outbox wake with Next.js `after()` after acknowledgment/commit.

The inbox processor uses a five-minute claim lease and parses the stored provider payload with a versioned adapter schema. SND-11 records known facts as pending observations for the later feature-owned consumers; informational and unknown events are inert, and unmatched identity is retained with content-free operator evidence. Duplicate delivery returns the original acceptance outcome without repeating business effects.

Raw payload content is restricted and redacted after 30 days in bounded hourly
batches. A still-pending delivery is dead-lettered before redaction rather than
being left claimable without its evidence. Hashes, routing identity, outcomes
and observation references remain; logs retain only delivery IDs, sizes,
timestamps, checksums, and safe error classes.

## HTTP ingress routes

All routes below use the Node.js runtime.

| Route                                               | Authentication                                                            | Synchronous responsibility                                                   | Target response                                    |
| --------------------------------------------------- | ------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | -------------------------------------------------- |
| `GET /auth/callback`                                | Supabase PKCE code + state                                                | exchange, verified Member bind, safe redirect                                | under 2 seconds                                    |
| `POST /api/slack/events`                            | Slack raw-body signature and timestamp                                    | URL challenge or durable accept; open required modal when action requires it | acknowledge under 3 seconds; target under 1 second |
| `POST /api/webhooks/instantly/[connectionPublicId]` | provider signature/secret, opaque public connection ID, and replay window | durable inbox accept                                                         | under 2 seconds                                    |
| `GET /api/health`                                   | public                                                                    | static process/version liveness                                              | under 100 ms                                       |
| `GET /api/ready`                                    | bearer `HEALTHCHECK_TOKEN`                                                | database reachability + schema range                                         | under 1 second                                     |
| `GET/POST/PUT /api/inngest`                         | Inngest signing protocol                                                  | function registration/invocation                                             | platform limit; workflow app only                  |
| `POST /api/internal/sending-orders`                 | bearer `INTERNAL_SERVICE_TOKEN`                                           | domain availability or order simulation; no side effect, no price            | under 10 seconds; workflow app only                |

Return `401` for a failed machine signature without revealing why. Return success for an already accepted duplicate. Rate-limit by provider/installation plus source network as a secondary signal; never trust IP allowlisting alone.

## Slack Connect contract

The checked, default-off slice includes channel provisioning, signed inbox
ingestion, recoverable card delivery and withdrawal, interactive Approve/Pass
modals, protected decisions and corrections, card updates, thread capture and
polling, scoped tasks and hourly client-chase intent, and the guarded approved
intro send. The adapter uses typed Fetch calls behind Slack ports; the receiver
requirement below describes the target boundary. Delivery freezes its
first-claim channel/content, uses a Submission-scoped effect and per-chunk
receipts, and reconciles uncertain responses through Slack metadata on the
original channel. An absent history match does not permit a duplicate post.
Only a persisted card receipt moves the candidate to Submitted. Decision
commands emit identifiers-only card-update intent and preserve immutable
original feedback through Member corrections. The intro send has a separate
exact approved, unsent claim on the handled Triage thread; its worker rechecks
Role, task and decision, and only confirmed delivery moves the candidate to
Introduced and completes the task. [The wire contract](plans/slack/handoff/phase2-db-sheet.md)
records the protected decision and thread ports. Hosted activation remains
disabled; local and CI evidence is separate from the two-workspace pilot gate.

V1 has one Provena-workspace installation and HTTPS transport. Configure the Slack app manifest in a checked-in redacted template under `packages/integrations/src/slack/manifest.yaml`; environment-specific URLs/IDs are injected during setup, and tokens are never in the manifest.

Use Bolt's schemas, middleware contracts, and Web API client behind a small Fetch-compatible custom Receiver owned by the Next.js Route Handler. The receiver must preserve raw bytes for signature verification before decoding Events API, block-action, and view-submission payloads; it must not start an Express listener or another HTTP server inside Vercel.

Minimum bot scopes are reviewed against actual methods and begin with `chat:write`, `channels:history`, `channels:read`, `groups:history`, `groups:read`, and the minimum user/profile lookup scope needed for external actors. Remove unused scopes after the compatibility test. Subscribe only to thread/channel events required by the PRD and guard against bot-self events.

### Candidate-card actions

- `action_id` and `callback_id` values are stable, versioned constants, not localized labels.
- Slack `value` fields contain only an opaque signed action reference, never candidate data. The server resolves Submission/Company/Role from PostgreSQL.
- Approve uses the button's short-lived `trigger_id` to open a confirmation modal synchronously. Its note field is optional; no decision exists until the modal submission is durably accepted and processed idempotently. A supplied note is normalized as a client message/decision note.
- Pass uses the button's short-lived `trigger_id` to open a feedback modal synchronously with Role Brain anti-pattern quick picks and free text. Modal metadata contains a short-lived opaque action reference. Submission validation rejects empty feedback via Slack field errors; no Pass decision exists until a non-empty modal is durably accepted.
- Opening either modal is the sole synchronous Slack Web API exception on ingress. Acknowledge the button within three seconds after `views.open`; acknowledge a valid view submission only after the protected database command commits, and return Slack field errors within the same deadline for invalid feedback.
- Every action verifies the Slack channel is the Submission's original mapped Company/Role channel (a retired channel remains valid for its existing cards), the actor is present in that Connect channel context, the action reference is fresh, and the Submission is still pending.
- A repeated or stale action receives an already-decided/stale UI response and cannot overwrite the decision.

### Threads

Store `channel_id`, card `message_ts`, and `thread_ts` on the Submission/provider mapping. Thread events are matched by installation + channel + thread timestamp, normalized into the unified message tables, and deduplicated by Slack event ID/message timestamp. Edits/deletions preserve provider provenance and audit rather than erasing canonical decision facts. Thread text is visible in the OS but does not enter V1 learning unless separately captured as structured Approve/Pass feedback.

### Pre-launch compatibility gate

Using two real sandbox workspaces joined through Slack Connect, prove and record fixtures for:

- external client user sees and clicks both card buttons;
- Provena-installed app receives the external action;
- both decision modals open for the external user, and Pass validates required feedback;
- Approve's optional note and Pass feedback payloads identify actor/channel correctly;
- external and Provena-side thread messages, edits, and duplicate deliveries arrive as expected;
- bot can post/update cards and read the thread with selected scopes;
- Connect channel ID changes/shares and app removal produce safe degraded behavior.

Failure blocks client launch and requires superseding [ADR 0004](./adr/0004-slack-connect-topology.md). Do not quietly add Socket Mode or client OAuth.

## Provider adapter contract

Provider SDKs and HTTP clients are isolated behind application ports. A representative base contract is:

```ts
type ProviderCallContext = {
  providerConnectionId: string;
  idempotencyKey: string;
  correlationId: string;
  deadline: Date;
  signal: AbortSignal;
};

type ProviderReceipt = {
  externalId: string | null;
  acceptedAt: string;
  rawArtifactId: string | null;
};

type ProviderErrorKind =
  | "invalid_request"
  | "unauthorized"
  | "rate_limited"
  | "transient"
  | "permanent"
  | "conflict"
  | "unknown";
```

Each method accepts an internal validated input plus `ProviderCallContext`, returns a normalized result/receipt, and throws only the typed provider error with redacted metadata. It must define:

- request/response Zod schemas;
- timeout, retry, and rate-limit mapping;
- idempotency support or Provena-side reconciliation substitute;
- pagination/cursor semantics;
- raw artifact retention and redaction;
- fake adapter and fixture-driven contract tests;
- health/capability probe that performs no side effect;
- reconciliation method for any state it can mutate.

### Adapter ownership

Crust account discovery is separate from every paid endpoint adapter. Its
workflows factory selects one bounded account-capability adapter only when
`CRUSTDATA_API_KEY` is configured. It performs the unfiltered
`/account/endpoints` inventory and `/account/credits` reads under one ten-second
deadline, with no retry and a 256 KiB bound per response. The neutral projection
retains only the reviewed API version, aggregate/endpoint rates, three endpoint
states, known field evidence, credits and safe receipts. It emits independent
Search/Profile proofs plus B's exact existing Contact observation/proof wire.
Any positive discovery charge becomes the monotonic
`provider_discovery_billed` account stop. The publication parent and existing
reconciler share this coordinator; constructing it makes no request and account
discovery alone authorizes no paid call.

The separate Professional Search adapter has one fixed
`POST https://api.crustdata.com/person/search` operation for API `2025-11-01`,
an exact professional-only field projection, an injected transport, a
thirty-second deadline, a 20 MiB response limit, and a 500-row ceiling. It does
not retry, paginate, perform Contact or Profile enrichment, or accept caller
URL/method/field overrides. The application layer strips unsolicited contact
data, quarantines individual invalid rows with bounded structural evidence, and
preserves truthful cursor, cardinality, byte, checksum, request-ID and exact
milli-credit evidence at their private boundaries.

Search photo paths have one explicit adapter alias: the durable
`professional_network.profile_picture_permalink` field identity maps to
`basic_profile.profile_picture_permalink` in Search permissions, requests and
responses. The selected account's free metadata confirms the latter path.
Exact leaf permission is required; a parent grant or the legacy path alone does
not grant the wire field, and an explicit denial takes precedence. Profile
Enrich keeps its independent permission mapping. A bounded Search read on
2026-10-05 returned the photo under `basic_profile` with no
`professional_network` object. The normalizer reads
`basic_profile.profile_picture_permalink` first, falls back to
`professional_network.profile_picture_permalink` for any receipt that still
carries it, and keeps the `basic_profile` value when both are present and
differ; either path must be an `https:` URL of at most 2048 characters, or the
photo is stored as absent. It preserves the stable snapshot evidence ID. Stored
requests, receipts and snapshots are not rewritten.

The Search normalizer also handles the wire formats observed in the selected
account on September 10, 2026: positive numeric position IDs become canonical
strings (zero means unavailable), employment timestamps retain their calendar date, and numeric education
years retain year precision. Blank optional text and URLs become absent evidence;
line breaks and tabs in professional text become spaces. An employer ID of zero
is unknown, while a Person ID of zero still fails identity validation. Returned
employer `professional_network_id` maps to the existing employer evidence field.
Blank industry entries are omitted. Bare company domains become HTTPS links;
company websites otherwise preserve HTTP or HTTPS without credentials. Profile and
image URLs retain their HTTPS requirement. Other protocols, malformed dates,
unsafe numeric IDs and unexpected value types still quarantine the affected row.
A retained 100-profile real Search response passed normalization after these
changes; regression fixtures use synthetic identities and content with those
observed shapes. Rejected raw profiles are not retained by the product, and an
already-completed all-quarantined receipt cannot be repaired by event replay.

The discovery reservation consumes the first credentialed read and stages an
exact, expiring discovery permit on the aggregate token row. While that permit
is active, every other Search, Profile and Contact admission waits. The adapter
paces the credits read from the permissions request's actual dispatch time by
the stricter of the durable and newly observed aggregate caps, also honoring a
successful permissions response's response-relative rate-window reset before
that read when it is an enforced cooldown (remaining requests 0, missing or
malformed), and refuses when either boundary cannot fit the same ten-second deadline. Exact normal
settlement clears the permit and advances the aggregate boundary from
settlement; lost, late, billing-stopped or revoked work leaves the permit to
expire. Thus a slow permissions response or newly reported restrictive cap
cannot let another endpoint race between the two account reads.

The registered child worker uses the separate
[`enrichment-member-provider.ts`](../apps/workflows/src/lib/enrichment-member-provider.ts)
factory: the existing workflows-only `CRUSTDATA_API_KEY` selects the Crust adapter; without it the
port is unavailable. Construction makes no request. The parent is registered and
the existing reconciler consumes recovery. M5 writes fresh account proof only
from complete validated discovery; missing proof waits without a paid call.

[`enrich-campaign-member-v1`](../apps/workflows/src/inngest/enrich-campaign-member.ts)
consumes `provena/campaign-member.enrich.requested.v1`. Its strict child schema
carries work, membership, request-outbox and correlation IDs, generation and
delivery ordinal; it adds no outbox registry entry. One sensitive operation acknowledges
the complete delivery and then claims through M4 with `expectedDeliveryOrdinal`.
The admission transaction checks that ordinal under the work lock: recovery
between acknowledgement and claim makes the old request stale before it can
reset successor evidence or call. Acknowledgement alone is never call permission.
Only an admitted attempt with a current permit can make the one bounded,
thirty-second provider call; atomic settlement owns the attempt, provider effect,
contact, membership and permit together. Profiles, addresses, claim tokens and
provider responses stay inside the operation. Driver/unknown-settlement errors
become fixed `enrichment_member_unavailable` errors inside `step.run`, without a
raw cause or compensating settlement.

Five transport retries are distinct from M4's paid-call and ambiguity budgets.
Every persisted wait uses `step.sleepUntil` outside the sensitive operation and a
new step ID for fresh admission on wake. After 32 waiting cycles the worker
returns `deferred` with the persisted next-eligible time; it does not fail the
work or spend a lost-fanout allowance. M4's claimed-wait recovery contract keeps
it discoverable after that deadline and owns any successor ordinal; the existing
reconciler now consumes those reservations. Actual runtime fault proof remains a
release requirement. The registered
`onFailure` checks the original request/generation/ordinal again and can fail
only unadmitted transport work. Processing, stale and possibly paid owners remain
recovery-owned; its unavailable error is the fixed
`enrichment_member_failure_unavailable`. No error path dispatches directly.

[`enrich-publication-v1`](../apps/workflows/src/inngest/enrich-publication.ts)
accepts only the existing strict publication envelope. It reloads and checks
the canonical Company, Role, batch, outbox, causation and correlation before
registering the stored generation. It reads at most five keyset pages of 100 work
items and verifies the complete set before fanout. Initial children reserve
ordinal 0; per-page DB-only reservation/acknowledgement steps keep 500 individual
SDK sends within 518 durable steps. Every send step/event ID contains the exact
work/generation/request/ordinal identity. Reservation owns correlation, and a
lost acknowledgement is explicitly unknown rather than proof of failed delivery.
This parent has no `onFailure` handler: canonical missing-parent/child recovery
belongs to M4. No child event is added to the outbox registry.

The parent and reconciler share
[`enrichment-connection-probe.ts`](../apps/workflows/src/inngest/enrichment-connection-probe.ts).
A durable step records one request token and timestamp before reservation and
network work. The shared reservation takes the aggregate token row before
the canonical Crust connection, then checks the latest accepted request
watermark, a thirty-second lease and fifteen-minute minimum cadence. Requests
older than thirty seconds or over five seconds ahead of DB time cannot admit;
replay of a token never makes another request. Proofs live forty-five minutes.
A proof younger than the cadence answers `current`. An older current proof
answers `current` only until the cadence allows a refresh, then a refresh is
leased ahead of expiry while the previous proof stays consumable; its settlement
replaces or clears that proof. Expired unsettled leases clear
proof and remain unknown. Retry-After extends the next eligible time from
settlement time without renewing proof freshness and also extends the aggregate
A/B cooldown before the staged permit is released.

The sensitive discovery step returns only strict safe observation and lease
evidence. Separate retryable steps persist health or a monotonic positive-charge
stop; failed writes never become an in-memory success. A late billing receipt
can stop discovery after lease expiry, while a revoked row remains unchanged
and receives only a redacted audit. Complete endpoint and required-field grants
plus a positive endpoint rate produce only that endpoint's fresh proof. Unknown
credits remain unknown; zero credits clears every proof and holds Contact work.
Transient/account failures clear every proof, while an isolated endpoint denial
cannot poison another endpoint. No healthy probe clears a prior batch hold.
Reservation and shared settlement take the aggregate token row before the
canonical connection, including when the previous cap is null; settlement can
conservatively tighten a newly observed cap. The reservation's exact staged
permit blocks every other credentialed A/B admission until normal settlement
clears it or its thirty-second lease expires. The retained legacy Contact
adapter accepts the durable aggregate cap, paces its second account read from
the first dispatch while honoring successful Retry-After, and its compatibility settlement takes the token row before
the connection to finalize only the exact staged permit. It still clears rather
than manufactures A proofs. Paid B admission keeps its own physical gate, then
the aggregate token row, connection and attempt/effect locks. No discovery path
takes a batch or Person lock.

The reconciler schedules the Crust probe and its unchanged Instantly step
independently with SDK parallel steps, retaining the existing eight-retry policy
and exact Instantly step identity. Retried Crust settlement reuses its actual
checkpointed evidence and cannot repeat HTTP; either provider's failure cannot
prevent the other's step from completing. No additional function is registered.
The absent workflows key selects the unavailable discovery port and records
disconnected configuration without a network request.

[`enrichment-recovery.ts`](../apps/workflows/src/inngest/enrichment-recovery.ts)
runs inside the existing fifteen-minute reconciler, before its unchanged
Instantly synchronization step. M4 returns separately bounded oldest-first scans
of 100 batches and 100 work items; the consumer processes both without inferring
new intent, ordinals, failure or paid-call permission. A recovered parent retains
its exact original outbox envelope while using a fresh reserved transport ID.
Processing/ambiguous owners stay with M4 attempt recovery. Database/transport
failures return controlled summaries, preserve due work and cannot replay an
already completed Instantly step. Closed counts are the only recovery telemetry;
actual SQL/Inngest failure-path acceptance remains required before release.

The separate manual Crust probe reuses these adapters and the paid adapter's
bounded transport through a private observation hook. Its public proof result
contains known schema paths, counts, closed status tokens and replacement
contacts; arbitrary provider fields and request identifiers are omitted. It
does not expose raw response capture through the product port. Preview is inert,
Phase A requires explicit operator invocation, and Phase B remains unavailable
until reviewed evidence proves the total request cost is at most two credits.
Retrospective charge headers never authorize a repeat. The manual probe was not executed by this change. It adds no separate worker
or cron.

The checked `SendingCampaignPort` Instantly adapter is explicitly constructed
with an injected transport. `release-sends-v1` is its sole production lead-add
caller, and composition selects it only when the independent exact-`1`
`SENDING_RELEASE_ENABLED` gate and `INSTANTLY_API_KEY` are both present. The
worker wakes every thirty minutes on every day, independent of the stored
timezone and window; PostgreSQL remains the release authority. It recovers
unfinished batches before fresh admission, fingerprints its
ordered control with the database-authored batch hash, rechecks every safety
operand, then records a fenced dispatch marker immediately before HTTP. An
expired claim with no marker can release its matching effect and requeue; after
the marker, uncertain completion remains reconcile-only. Readback exhausts the
listing before adopting any enrollment; a failed later page cannot certify a
unique identity from an earlier page. Repeated identical provider identities
deduplicate, conflicting provider IDs or enrollment metadata remain unresolved,
and addresses compare using canonical email casing. Pending evidence retains the
debit and recovers through listing without another add. Retryable definite
rejection may release the current fences. Permanent and unauthorized rejection
atomically settle the control and batch, preserve the conservative debit, gate
new admission, and create one operator task; unauthorized also disconnects the
actual provider connection until a successful probe restores it. The adapter
validates campaign and day configuration, scoped lead mutations, webhook
metadata and complete mail-page responses. Mutating timeouts or undecodable
successes retain ambiguity; the adapter never authorizes a retry. Rich mail
observations retain nullable provider links. The separate legacy
`ReplySyncPort` wrapper refuses incomplete attribution without advancing a cursor,
and is also unused by production. No provider credential, runtime gate, or
hosted activation accompanies this checked contract. Synthetic tests prove request/response
handling; physical pacing, continuation, complaint and full-history capabilities
still require the separately authorized proof worksheet.

SND-15's checked mail-history processor passes each durable claim's campaign,
mailbox, opaque cursor history, overlap and frozen upper bound to those reviewed
mail-page methods. It rejects cross-scope rows and cursor cycles, and certifies a
watermark only after an injected store atomically commits an exhausted page.
The checked database repository implements exact-resource leases over
`private.claim_sending_resource_cursor`, checkpoints a newly frozen bound before
returning the claim, persists continuation tokens and exhausted watermarks through
the fenced settlement function, and records each full mail page in one statement
through `private.record_sending_observation` with source `reconcile`. Failed pages
preserve the frozen scan and optional provider retry time in versioned cursor JSON;
not-yet-due claims are released without returning provider work. The reviewed
Instantly campaign runner carries a bounded numeric `Retry-After` on rejected
reads, and the orchestrator anchors it to the post-call settlement time before
the repository stores it. M12.C1 and its checked database adapter supply eligible
mail resources in durable oldest-incomplete order. M12.C1 also supplies
worker-granted, identity-fenced subscription reads and path merges under
`provider_connections.config_json.webhook`. These ports are route-composed only
as the complete history processor set. The outbound-attribution processor
uses the same durable cursor allowance, advances only after every exact provider
row is attributed or durably acknowledged unresolved, and retains typed rate-limit
timing. M12.C1 provides the bounded provisional-candidate read and exact outbound evidence acknowledgement
store as a private-personal-content, security-definer-only port: it returns only
a closed outcome, grants only backup direct reads, and redacts address,
subject, and body columns after ninety days through bounded worker cleanup.
Provider-omitted bodies carry an explicit non-content availability marker; SQL
NULL private content is reserved for the completed redaction state. The
production route composes that candidate read, acknowledgement, source-neutral
observation command, protected reply store and inbound reducer. Complete-history
mail processors and webhook subscription recovery are consumed by the same
production reconcile route. Provider access stays
default-off unless `INSTANTLY_API_KEY`, `INSTANTLY_WEBHOOK_SECRET`, and the
canonical HTTPS `WORKFLOWS_ORIGIN` are all configured. Valid local HTTP app
configuration leaves webhook management unavailable, rather than passing an
invalid subscription scope into the worker and blocking independent history,
reply-handoff and completion recovery. When configured, the scheduled
reconciler exhausts a bounded workspace list before adopting one exact all-events
URL and may create the first registration through the durable provider-effect
store keyed by provider connection. Once identity is stored, a missing/deleted,
duplicate, ambiguous, or unknown registration raises durable operator work and is
never automatically recreated. A disabled registration resumes only from an
exact completed operator task, reconciles before retry, verifies active readback,
and consumes that immutable transition. Configuration absence makes no provider
call. Secret rotation remains unavailable: there is no reviewed durable
secret-version identity or update command, so operations must contain delivery
with polling and follow the runbook rather than changing the secret out of band.
The complete read runtime also projects `listWebhookDeliveries`. The checked lag
inspector exhausts bounded opaque pages and merges only lag metadata after a
complete scan; an unresolved retry group becomes lagging at sixty minutes and a
later successful delivery clears that group's open failure. It never recovers
content or writes provider connection status. The checked database health adapter
path-merges lag evidence without writing the probe-owned connection status;
the canonical route projects this read capability but does not yet schedule its
bounded delivery-log inspection. Transport-lag health therefore remains an
explicit SND-15 residual rather than an inferred healthy state.

| Adapter                 | Canonical Provena ownership                                                                                                                                                                                                                              | Required V1 operations                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Capability gate before live use                                                                                                                               |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Crust                   | normalized professional snapshot; B owns contact enrichment                                                                                                                                                                                              | enrich published person through B only                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | fresh endpoint, rate, cost/cardinality and account proof                                                                                                      |
| Crust (sourcing chat)   | free company/value resolution and vocabulary discovery for the chat tool loop (`packages/integrations/src/crust/company-identify.ts`, `search-autocomplete.ts`)                                                                                          | resolve a named company/school/title/etc. (F8), explore a field's real dataset vocabulary (F10)                                                                                                                                                                                                                                                                                                                                                                                                                                                       | same account proof as Crust above; free endpoints only, no separate execution flag                                                                            |
| Crust (sourcing search) | paid person/company search for the chat tool loop and the run (`packages/integrations/src/crust/professional-search-contract.ts`, `company-cohort-search.ts`)                                                                                            | preview a draft spec's match count and samples (F9), find a kind of company (F11), pull a run's batch (F6)                                                                                                                                                                                                                                                                                                                                                                                                                                            | same account proof as Crust above; each call is admitted through the shared per-account rate gate and spent at most once, never retried                       |
| Crust (company facts)   | cheap by-id company snapshot and expensive weekly headcount history/funding rounds, cached in `app.company_facts`/`company_headcount_history`/`company_funding_rounds` (`packages/integrations/src/crust/company-search-by-ids.ts`, `company-enrich.ts`) | fetch/cache whatever a checklist scan's `employer_definition` requirement or `employer_growth` preference still needs (S3, PRO-302); the snapshot's name, headcount, last round type and date are kept, and a `while_there` stage or size it cannot decide can plan the history fetch (PRO-311); so can a "raised within" milestone whose snapshot records a last round it cannot settle (PRO-317); since prompt v18 (PRO-319) the chat agent drafts that milestone as a definition, so such a request makes no `find_companies` or `web_search` call | same account proof as Crust above; each call is admitted through the same shared per-account rate gate, capped at 100 history fetches per run and 25 per page |
| Clay                    | same normalized enrichment outcome                                                                                                                                                                                                                       | fallback enrich only                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | enable only below locked ~70% Crust cohort threshold                                                                                                          |
| Instantly               | campaigns/copy/membership/suppression/messages                                                                                                                                                                                                           | domain/inbox status, warmup/caps, add leads to fixed step copy, stop, replies/bounces/unsubscribe webhook/reconcile                                                                                                                                                                                                                                                                                                                                                                                                                                   | selected plan supports every required operation and stable IDs/signatures                                                                                     |
| HeyReach                | Provena Candidate/message mirror; provider owns manual campaign                                                                                                                                                                                          | CSV format, read-only reply poll, match by LinkedIn URL, stop/remove if available                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | reply-send and reliable stop/remove endpoints; manual fallback documented                                                                                     |
| Slack                   | Submission/decision/messages                                                                                                                                                                                                                             | cards, actions/modals, thread sync, notification                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | two-workspace Connect compatibility gate                                                                                                                      |
| OpenAI                  | prompt/input/output/approval provenance                                                                                                                                                                                                                  | Structured Outputs for Brains, labels and drafts; the tool-free-or-tool-looped sourcing chat turn (F4-F12) and the sourcing profile judge (F13)                                                                                                                                                                                                                                                                                                                                                                                                       | selected model/schema limits, data controls, latency/cost                                                                                                     |
| JD extraction           | original URL/text/provenance                                                                                                                                                                                                                             | hardened fetch/extract                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | allowlisted protocols, SSRF/DNS rebinding/redirect/MIME/size handling                                                                                         |
| Company research        | Company Brain version/sources                                                                                                                                                                                                                            | bounded fixed-schema research                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | provider selection, citations, timeout/error behavior                                                                                                         |

Provider capability gates choose adapter configuration, not canonical data shape. The fake adapter must implement the same application port so product development can proceed without an external account. The sourcing chat tool loop's adapter
(`packages/integrations/src/sourcing-chat/openai-sourcing-chat.ts`) and the
judgement worker's adapter
(`packages/integrations/src/sourcing-judgement/openai-sourcing-profile-judge.ts`)
are described in full, including their per-tool caps and gates, under
**Function policy** below rather than duplicated here.

### Checked JD extraction contract

The checked credentialless adapter accepts public HTTPS Google Docs and generic
HTML, XHTML, or plain-text pages. It revalidates and pins public DNS on every
hop, follows at most five redirects, uses a two-second connection and ten-second
total deadline, limits compressed and decoded content to 2 MiB each, and limits
normalized output to 250,000 Unicode code points. Pull-request tests use only
synthetic responses.

The application-visible failure codes are `invalid_url`,
`blocked_destination`, `redirect_limit`, `timeout`, `http_status`, `too_large`,
`unsupported_mime`, `login_required`, `empty`, and `extraction_failed`. They
contain only a correlation ID and route every operator failure to the paste
fallback. Telemetry records that code plus extractor version, source family, and
coarse duration/size buckets; URLs, hosts, resolved addresses, headers, and
response bodies are forbidden.

## Suppression and send safety

Every outbound provider command performs a fresh database `check_contact_safety` immediately before the provider call, independent of earlier sourcing/publication checks. The result binds Company, Person/contact identifier, Candidacy, provider connection, purpose, and timestamp.

- A failed/unknown check blocks the send; safety fails closed.
- Unsubscribe, Not Interested, manual DNC, and bounce callbacks first create/reconcile suppression/contact state before any future command can claim.
- A provider stop/remove command is enqueued immediately after suppression. Internal blocking does not wait for provider success.
- If HeyReach cannot stop remotely, create a high-priority operator task with the documented manual stop procedure.
- No retry may reuse an old safety approval across a newer suppression event.

## Reconciliation

Callbacks improve latency but are not trusted as complete. Reconciliation functions store cursors in PostgreSQL and initial schedules are:

| Provider/state                                     | Interval   | Lookback/repair behavior                                     |
| -------------------------------------------------- | ---------- | ------------------------------------------------------------ |
| Instantly replies/bounces/unsubscribes/send status | 5 minutes  | overlap last 15 minutes; dedupe external IDs                 |
| Instantly warmup/inbox/domain state                | 15 minutes | full active-inbox refresh daily                              |
| HeyReach replies                                   | 5 minutes  | overlap last 30 minutes; unmatched queue                     |
| Slack pending card/thread state                    | 10 minutes | pending submissions and recent threads; no pipeline scraping |
| Outbox/inbox expired leases                        | 1 minute   | reclaim eligible work                                        |
| Storage orphan artifacts                           | daily      | quarantine/retention policy                                  |
| Cross-table consistency                            | hourly     | current projection vs latest event/decision/suppression      |

A cursor advances only after the page is durably normalized. Partial failures leave the cursor at the last complete point. Provider timestamps and Provena receipt timestamps are both stored.

## Workflow testing

Required deterministic tests:

- Zod rejects PII fields and unknown event versions;
- function registry contains every exported function exactly once;
- retries do not duplicate provider effects or business events;
- lost immediate outbox wake recovers on the scheduled sweep;
- crash after event send/before publication mark is semantically idempotent;
- expired leases are reclaimed and stale claim tokens cannot finalize;
- provider `429`, auth failure, malformed payload, timeout, and permanent rejection map correctly;
- suppression added between publication and send blocks the provider call;
- duplicate/out-of-order webhook and polling observations converge;
- bulk concurrency cannot starve an interactive Slack/Triage event;
- Slack signatures/replay limits and Connect action authorization use committed fixtures;
- logs, traces, Inngest events, step results, and errors pass PII/secret redaction tests.

## Feature integration acceptance checklist

Apply the relevant items only when a full-stack feature introduces the named
integration behavior:

- the workflow app registers locally at `http://127.0.0.1:3001/api/inngest` and the Dev Server shows the feature's reviewed functions;
- one typed event traverses web command -> committed outbox -> immediate wake -> dispatcher -> consumer -> `job_runs` with one correlation ID;
- disabling the wake still completes through the one-minute sweep;
- all ingress routes verify raw bodies, deduplicate, acknowledge within budget, and normalize asynchronously;
- fake adapters cover success, retry, rate limit, permanent failure, and reconciliation;
- database credentials and provider secrets remain within their deployable/Vault boundaries;
- workload concurrency/retry policies are declared in code and verified in registry tests;
- recovery alerts trigger from synthetic aging/dead-letter rows;
- the Slack Connect compatibility gate passes before any live client;
- every live provider capability gate is recorded without leaking provider-specific state into the domain model.
