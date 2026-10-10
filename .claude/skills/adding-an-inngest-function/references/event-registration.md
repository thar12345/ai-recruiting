# Registering an outbox event

Read this when the function is triggered by a new event, or when you change an existing event's schema, lane or ownership.

Contents:

- When you need a new event
- The envelope
- Naming
- Add the schema, name and registry entry
- Ownership partition
- Producer parity with SQL
- How an event reaches the function
- Tests that pin the registry

## When you need a new event

- A cron-only function needs no event. See `createRedactWebhookPayloads` in `apps/workflows/src/inngest/redact-webhook-payloads.ts` (trigger is `cron(...)`).
- A new consumer of an existing event needs no new event. Add the existing `eventType` as a trigger.
- A new unit of durable work that a database command requests needs a new event.

## The envelope

`outboxEventEnvelopeSchema` in `packages/contracts/src/outbox-events.ts` is strict and PII-minimised. Every field is an opaque UUID, a nullable UUID, or `schemaVersion: 1`:

`candidacyId`, `causationId`, `companyId`, `correlationId`, `outboxEventId`, `recordId`, `roleId`, `schemaVersion`.

A handler that needs a name, address, message body, complaint, prompt or profile reloads it from PostgreSQL inside the step that uses it. `recordId` is the id of the durable row the worker claims (a job run, a request row, a send row).

## Naming

- Event name: `provena/<area>.<action>.requested.v1`. Examples in the registry: `provena/triage-reply.send.requested.v1`, `provena/slack-channel.provision.requested.v1`.
- Export the name as a constant with `as const` when more than one file uses it, as `triageReplySendRequestedEventName` does.
- The schema and the registry entry both stay at version 1 until a deliberate version change. `validateOutboxEvent` rejects any other `schemaVersion` as `unsupported_schema_version`.

## Add the schema, name and registry entry

All in `packages/contracts/src/outbox-events.ts`:

1. Extend the envelope and close it. Pin every identifier the event does not need to `z.null()` so consumers cannot infer unrelated work:

   ```ts
   export const exampleRunRequestedEnvelopeSchema = outboxEventEnvelopeSchema
     .extend({
       candidacyId: z.null(),
       causationId: z.null(),
       companyId: z.uuid(),
       outboxEventId: z.uuid(),
       roleId: z.uuid(),
     })
     .strict();
   ```

   Never add a field that carries free text. `validateOutboxEvent` runs `findUnsafeEventValues` before parsing and dead-letters a payload holding personal data.

2. Add a doc comment naming the SQL producer, what `recordId` is, and what stays off the envelope.
3. Add an entry to `outboxEventRegistrySource`:

   ```ts
   "provena/example.run.requested.v1": Object.freeze({
     lane: "interactive",
     schema: exampleRunRequestedEnvelopeSchema,
     schemaVersion: 1,
   }),
   ```

   `OutboxEventName` is derived from these keys, so registering is the only way to add a name.

4. Pick the lane (`OutboxWorkloadLane` in `packages/domain/src/outbox-dispatch.ts`): `interactive` for a Member or operator action, `bulk` for batch work, `integration` for provider calls, `recovery` for sweeps. The lane is for observability only. Inngest `concurrency` does the throttling.
5. Export the schema, type and name constants from `packages/contracts/src/index.ts`. Consumers import from `@provena/contracts`, never from `src`.

## Ownership partition

Dispatch ownership is explicit so dispatchers cannot overlap (`a2OutboxEventNames`, `a3CompanyBrainOutboxEventNames`, `genericOutboxEventNames` in the same file).

- Default: do nothing. A registered name that is not in a separate list falls into `genericOutboxEventNames`, which `dispatch-outbox-v1` claims (`apps/workflows/src/inngest/outbox-dispatcher.ts`).
- Role Brain events belong to `dispatch-a2-outbox-v1` and Company Brain generation to `dispatch-a3-company-brain-outbox-v1`. Add to one of those lists only when a capability owns its own dispatcher. That also needs a new dispatcher function and a new id in every inventory, and it changes the ownership split described above `createOutboxDispatcher`; surface it to the user first.

## Producer parity with SQL

Producers are SQL, not TypeScript. A migration function inserts into `app.outbox_events` in the same transaction as the durable row. Example: `supabase/migrations/20260917070000_triage_reply_send.sql` (search for `insert into app.outbox_events`).

Rules the dispatcher enforces:

- `event_type` must be a registered name. An unknown name dead-letters every row as `unknown_event_type`.
- `payload_json` must be built with `pg_catalog.jsonb_build_object` and carry exactly the registered schema's keys. An extra or missing key dead-letters every row as `invalid_event_payload`. A `null` still needs its key.
- `payload_schema_version` is `1`, and `idempotency_key` is stable per aggregate, such as `'<name>:' || row_id::text`.
- Insert the job row (`app.job_runs` with a `job_type` equal to the function id, when the capability uses one) in the same transaction.

Write the migration with the `adding-a-migration` skill. Then run the parity check, which reads migration text and registry only (no database):

```
pnpm exec tsx scripts/database/verify-outbox-event-producers.ts
```

It prints one line per mismatch and exits 1 when any exist. Confirm none names your event. It is not wired to a package script, so run it by hand. It cannot check values, so also add a per-event test that runs `validateOutboxEvent` on the producer's literal payload when anything is subtle.

## How an event reaches the function

1. The producing command commits the outbox row.
2. `dispatch-outbox-v1` wakes on `provena/outbox.scan.requested.v1` or its every-minute cron, claims rows for `genericOutboxEventNames`, validates them with `validateOutboxEvent`, and publishes through `createOutboxPublisher` (`apps/workflows/src/inngest/outbox-publisher.ts`).
3. The web app may wake the dispatcher after commit with `scheduleCommittedOutboxWake` in `apps/web/src/server/a2-outbox-wake.ts`. The cron sweep is the recovery path, so a missed wake only delays work.

## Tests that pin the registry

Update `packages/contracts/test/outbox-events.test.ts`:

- The sorted `outboxEventNames` list.
- The `genericOutboxEventNames` list in the partition test.
- A case that `validateOutboxEvent(name, 1, payload)` accepts a valid envelope and rejects extra keys, a wrong null, and a personal-data value.

Run `pnpm --filter @provena/contracts test`.
