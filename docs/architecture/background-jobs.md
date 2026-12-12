# Background jobs

Durable intent leaves Postgres through a transactional outbox, becomes Inngest
events, and is performed by Inngest functions in `apps/workflows`. Inngest holds
no business state. Every function reloads what it needs from Postgres.

## Transactional outbox

`app.outbox_events` holds one row per event. Columns include `aggregate_type`,
`aggregate_id`, `event_type`, `payload_json`, `payload_schema_version`, a unique
`idempotency_key`, correlation and causation ids, `status`, `first_eligible_at`,
`available_at`, `published_at`, `attempt_count`, and a lease (`claimed_by`,
`claim_token`, `lease_expires_at`). Checks require claim columns to be set or
cleared together and `succeeded` to coincide with `published_at`. The trigger
`private.protect_outbox_event_intent` freezes the intent columns.

Producers are `private.*` doors that insert the row in the same transaction as
the state change. Examples are `private.request_sourcing_run`,
`private.request_campaign_copy_draft`, `private.setup_role_sending`,
`private.record_reply`, `private.accept_webhook_event`,
`private.accept_context_item_part`, `private.store_member_context_item`,
`private.remove_member_context_item` and `private.request_autonomous_sourcing_cycle`.

### Envelope and registry

- `outboxEventEnvelopeSchema` in `packages/contracts/src/outbox-events.ts` is a
  strict object: `candidacyId`, `causationId`, `companyId`, `correlationId`,
  `outboxEventId`, `recordId`, `roleId` and `schemaVersion`. All ids are UUIDs.
- Per-event schemas extend the envelope. A few add one controlled field, such as
  `providerConnectionId`, `dispatchGeneration`, `inviteKind` or `reason`.
- `recordId` points at the durable work row. Handlers reload every body and
  personal field from Postgres inside a step.
- `outboxEventRegistry` in the same file maps versioned names
  `provena/<noun>.<verb>.requested.v1` to a lane, a schema and a schema version.
  `OutboxEventName` derives from its keys, so an event must be registered before
  it exists.
- `provena/person-profile-refresh.requested.v1` is written by `private.queue_person_profile_refresh` in the same transaction as the request row. It carries the envelope only, with `recordId` the refresh row. See [person-profile-refresh.md](person-profile-refresh.md).
- `provena/role-talent-study.requested.v1` is written by `private.queue_role_talent_study` in the same transaction as a Member's request row. It carries the envelope only, with `recordId` the study row. The sweep's requests write none. See [role-talent-studies.md](role-talent-studies.md).
- `provena/booking.sync.requested.v1` is written by `private.request_booking_sync` when an authenticated Google Calendar ping arrives and no sync is already pending for the connection, and by `private.request_due_google_calendar_syncs` from `sweep-google-calendar-syncs-v1` for a connection due a sync. It carries the envelope and the Company, with `recordId` the provider connection. See [booking-sync-google-calendar.md](booking-sync-google-calendar.md#pings).
- `validateOutboxEvent` returns `unknown_event_type`,
  `unsupported_schema_version`, `event_payload_contains_personal_data` or
  `invalid_event_payload`. Errors carry dotted paths, never values. The personal
  data check is `findUnsafeEventValues` in `packages/domain/src/personal-data.ts`.

### Lanes and ownership partitions

Lanes are `bulk`, `interactive`, `integration` and `recovery`, defined in
`packages/domain/src/outbox-dispatch.ts`. They are observability labels. Inngest
configuration owns concurrency, and the outbox table has no lane column.
`app.job_runs.workload_lane` has a check over the same four values.

Partitions keep dispatchers from overlapping:

| Partition                        | Events                     | Dispatcher                            |
| -------------------------------- | -------------------------- | ------------------------------------- |
| `a2OutboxEventNames`             | The two Role Brain events. | `dispatch-a2-outbox-v1`               |
| `a3CompanyBrainOutboxEventNames` | Company Brain generate.    | `dispatch-a3-company-brain-outbox-v1` |
| `genericOutboxEventNames`        | Everything else.           | `dispatch-outbox-v1`                  |

### Claim, retry and dead letter

- `private.claim_outbox_events` takes a batch, a lease, a worker id, a claim
  token and an event-type allowlist. It dead-letters rows past the eligibility
  window and raises a `provider_failure` operator task. It claims due `pending`
  rows and `processing` rows with expired leases using `skip locked`. Siblings
  are `private.mark_outbox_published` and `private.fail_outbox_event`. Company
  Brain has its own claim, mark and fail doors that accept no event list.
- `dispatchOutboxBatch` in `packages/application/src/outbox-dispatch.ts` claims a
  batch, then per row runs validate, publish and `markPublished`. Marking is per
  row, never per batch. A lost acknowledgement leaves the row eligible, and it is
  resent with the same id.
- The retry schedule is in `packages/domain/src/outbox-dispatch.ts`: growing
  delays with deterministic jitter from the row UUID, a bounded attempt count and
  a bounded eligibility window. `planOutboxFailure` decides retry or dead letter.
  `checkOutboxFinalization` refuses a stale token, an expired lease or a terminal
  row.
- Validation failures are permanent. The row dead-letters and an operator task
  is raised.
- `apps/workflows/src/inngest/outbox-publisher.ts` calls `inngest.send` with the
  outbox row id as the event id, so Inngest dedupes. Failures classify as
  `inngest_unauthorized` and `inngest_rejected` (permanent) or
  `inngest_unavailable` (retryable).

### Dispatch and wake

Dispatchers trigger on `provena/outbox.scan.requested.v1` and a one-minute cron.
All three use concurrency 1 and 8 retries. Worker ids are a hash of the run id.

- `apps/workflows/src/inngest/outbox-dispatcher.ts` loops batches inside a time
  budget shorter than the lease.
- `apps/workflows/src/inngest/a2-outbox-dispatcher.ts` runs one batch per run.
- `apps/workflows/src/inngest/company-brain-outbox-dispatcher.ts` first recovers
  stale generations with `private.recover_company_brain_generations`, then
  dispatches.

The immediate wake is `scheduleCommittedOutboxWake` in
`apps/web/src/server/a2-outbox-wake.ts`. After commit it uses Next `after()` to
send the scan event through a separate Inngest client that holds only the event
key. Failure is logged and swallowed because the cron owns recovery. Callers are
server actions and the Slack interaction handler. Webhook intake does not wake.

## Inngest runtime

- The client `apps/workflows/src/inngest/client.ts` sets the app id, signing keys
  with optional fallback, checkpointing, the logger and the observability
  middleware.
- `apps/workflows/src/inngest/observability-middleware.ts` logs
  `workflow_started`, `workflow_completed`, `workflow_retrying` and
  `workflow_failed`, captures final failures in Sentry and sets the correlation
  context to the Inngest run id.
- The composition root `apps/workflows/src/app/api/inngest/route.ts` loads
  configuration per request (503 when invalid), builds a fresh worker database
  and adapters, calls `serve`, and closes the database in `finally`. Missing
  provider keys select `unavailable*` adapters, and gated sending adapters
  become null, so those paths fail closed with `provider_not_configured` or
  `configuration_unavailable`.

### Per-function policy pattern

1. A versioned id `<verb>-<noun>-v1` and a typed trigger whose schema is the
   envelope schema. Cron and sweep functions use `cron(...)`. Dual-trigger
   functions revalidate `event.data` and throw `NonRetriableError` on mismatch.
2. Explicit `retries`. Zero for the paid people search in
   `execute-sourcing-run-v1`, low for AI and provider work, higher for sweeps and
   database-only work.
3. `concurrency` as a global limit plus a key such as `event.data.recordId`,
   `roleId` or `companyId` with limit 1, serialising per aggregate.
4. `onFailure` reparses the original envelope and calls a SQL `dead_letter_*`
   door inside `step.run`. Inngest registers each as `<id>-failure`.
5. One `step.run` wraps one sensitive operation: claim, then provider or AI
   call, then settle. Steps return outcomes and codes only, because Inngest
   persists step output. Errors are wrapped opaquely.
6. A busy lease throws `RetryAfterError` with a retry time. Plain retryable
   failures throw to spend a retry.

## Function inventory

The full inventory by subsystem is in
[background-functions.md](background-functions.md).

## Job runs and leases

`app.job_runs` records a worker attempt: `job_type`, `workload_lane`,
`subject_type`, `subject_id`, `inngest_run_id`, `status`, `attempt_number`, a
unique `(job_type, idempotency_key, attempt_number)`, `heartbeat_at`, `error_code`
and `correlation_id`. Claim token and lease columns are paired by a check.
Terminal status coincides with `completed_at`.
`refresh_bucket` is the period a refresh job is for: the first day of a month for a Company Brain refresh and
the UTC day for a market company lookup, which has a unique job per company and bucket, and for a market news
research task.

Lifecycle, as implemented for Company Brain in
`packages/application/src/company-brain-generation.ts`:

1. A producer door inserts a `pending` job run and an outbox row together.
2. The worker calls `private.claim_<job>(job_id, outbox_event_id, claim_token,
lease_seconds, inngest_run_id)`. The door locks the row, accepts `pending` or
   an expired lease, and returns `claimed`, `busy`, `replayed`,
   `already_terminal`, `stale_superseded` or `not_found`.
3. The provider or AI call runs outside any transaction.
4. `heartbeat_<job>` extends the lease and answers `claim_lost` on a token
   mismatch.
5. `complete_<job>` or `fail_<job>` is fenced by the token.
6. `onFailure` calls `dead_letter_<job>`.

Some subsystems use their own lease tables: `app.message_draft_jobs`,
`app.triage_reply_sends`, `app.slack_channel_requests`,
`app.reply_classification_jobs` and `app.enrichment_work_items`.

Stale-lease recovery: `private.recover_company_brain_generations` runs from the
A3 dispatcher, `private.recover_enrichment_work` from `reconcile-provider-v1`,
and reply and triage recovery doors from `reconcile-sending-v1`. Outbox rows
recover because an expired `processing` lease is claimable.

## Provider effects

`executeProviderEffect` in `packages/application/src/provider-effects.ts` makes a
provider side effect at most once.

- Identity comes from `deriveProviderEffectIdentity` in
  `packages/domain/src/provider-effect.ts`: key `v1|<effectName>|<subjectUuid>`,
  scope `provider_effect:<provider>` and a provider-visible reconciliation tag.
- The claim returns `claimed`, `in_flight`, `expired_claim` (reconcile first),
  `completed` (replay without a call), `failed_permanently` or
  `fingerprint_conflict` (treated as corruption, never calls).
- `perform` runs between two port calls and never inside a transaction. Accepted
  results complete. Retryable rejection releases. Permanent rejection fails.
  Ambiguous results reconcile, then complete, stay ambiguous for an operator, or
  release if the effect was proven absent.
- `providerEffectFollowUp` maps a result to `done`, `retry_through_outbox` or
  `alert_operator`. An ambiguous result never retries automatically.
- The store is `packages/database/src/provider-effect-repository.ts`, worker
  only, over `app.idempotency_records` and the `private.*_provider_effect` doors.
  Leases anchor on `transaction_timestamp()`.
- The testkit conformance suite
  `packages/testkit/src/provider-effect-conformance.ts` runs against the
  in-memory fake and the database adapter.

## Webhook inbox

`app.webhook_inbox` stores a verified delivery before any processing: provider,
connection, an external event id or a dedupe key, `payload_json`,
`payload_sha256`, `signature_verified_at`, status, attempts, `next_attempt_at`, a
lease and `retention_expires_at`. A partial unique index dedupes by connection
and external event id.

- Instantly intake is `apps/workflows/src/app/api/webhooks/instantly/[connectionPublicId]/handler.ts`.
  See [outreach-and-sending.md](outreach-and-sending.md).
- Slack intake is `apps/web/src/app/api/slack/events/handler.ts`. See
  [slack-client-approval.md](slack-client-approval.md).
- Both call `private.accept_webhook_event`, which upserts the dedupe key, inserts
  the inbox row and appends a `webhook.process.requested.v1` outbox row in one
  transaction.
- Booking intake from cal.com and Calendly is under
  `apps/workflows/src/app/api/webhooks/`. It calls
  `private.accept_booking_webhook` instead, and `process-calcom-inbox-v1` claims
  those rows. See [booking-sync.md](booking-sync.md).
- `process-webhook-inbox-v1` and `process-slack-inbox-v1` claim rows through the
  provider-filtered `private.claim_webhook_deliveries`. A wake for the other
  provider claims nothing.
- `planWebhookFailure` in `packages/domain/src/webhook-inbox.ts` sets retry
  delays and dead-letter at a bounded attempt count. Unknown event types complete
  without a state change. Ordering uses a provider timestamp watermark in
  `decideWebhookProcessing`.
- `redact-webhook-payloads-v1` replaces expired payloads with a redaction marker.

## Local Dev Server

`pnpm dev` runs web, workflows and `scripts/local/inngest-dev.ts` together. The
script runs a digest-pinned Inngest image with `--no-discovery` and an explicit
`--sdk-url` to the workflows route. `pnpm test:integration` runs
`scripts/local/verify-workflow-runtime.ts`, which starts the workflows server and
Dev Server, checks the exact function registry, and drives the canary, outbox
dispatch and provider reconcile. See
[testing-and-quality-gates.md](testing-and-quality-gates.md).

## Known gaps

- `provena/outbox.scan.requested.v1` is registered in lane `recovery` and
  listed in `genericOutboxEventNames`. No SQL door writes it as an outbox row.
  It is only sent directly as a wake.
- `provena/context-request.queued.v1` is registered in lane `interactive` and
  listed in `genericOutboxEventNames`. `private.queue_context_request` writes it
  for every queued request. No Inngest function consumes it, so the dispatcher
  publishes it and nothing listens. See [client-context.md](client-context.md).
- Code comments cite "ADR 0005" for the retry schedule. No ADR file exists in
  the repository.
