# Runtime policy for a worker function

Read this when you choose retries, concurrency or step boundaries, or when you decide whether a failure should throw or return. The worked example is `apps/workflows/src/inngest/classify-reply.ts`; the template is `function-template.ts` beside this file.

Contents:

- Why steps are the privacy boundary
- What may leave a step
- Step boundaries
- Retries
- Concurrency
- Throw or return
- Busy leases
- onFailure
- Triggers and crons
- Size and time limits

## Why steps are the privacy boundary

Inngest persists step inputs and outputs in run history. `AGENTS.md` says events carry versioned, validated, non-sensitive identifiers, and the same reasoning applies to what a step returns. The worker reloads sensitive data from PostgreSQL inside the step that uses it, and the data stays in that step.

PostgreSQL is the canonical state. Do not keep durable business state in module memory, `/tmp` or an in-process queue. Provider network calls do not run inside database transactions. Persist the durable intent before the provider call or the handoff.

## What may leave a step

Allowed in a `step.run` return value, an event payload, an error message or a log field:

- UUIDs, job and record ids, and the `correlationId`.
- Outcome names such as `completed`, `failed`, `stale`, `busy`, `not_found`.
- Error codes and booleans such as `labelApplied`.
- Counts and ISO timestamps such as `retryAt`.

Not allowed: message bodies, subjects, addresses, names, profiles, transcripts, prompts, complaints, provider response bodies, credentials, claim tokens, or any value from the claim's `input`.

How the repository enforces it:

- `validateOutboxEvent` runs `findUnsafeEventValues` on every event payload.
- Tests assert on the serialised result. See "completes a fake-backed classification and persists no reply text" in `apps/workflows/src/inngest/classify-reply.test.ts`.
- `assertNoPersonalData` and `findPersonalDataLeaks` in `packages/testkit/src/personal-data-canary.ts` check a value on both the payload and the log surface. Use them for a new output shape.
- Error messages are persisted too. Wrap driver errors in an opaque message and keep the original as `cause`: `throw new Error("outbox_dispatch_failed", { cause })` in `apps/workflows/src/inngest/outbox-dispatcher.ts`.
- Log with `workflowsLogger` from `apps/workflows/src/observability.ts`, with ids and codes only.

## Step boundaries

- One `step.run` per sensitive operation. If a claim reloads bodies and a model call uses them, both belong in one step so the bodies never cross a boundary. Splitting them would put the text in run history.
- Make each step safe to run twice. The claim, the job lock and the effect row in PostgreSQL are what make a retry harmless. `send-triage-reply.ts` documents how a retry never resends.
- Step ids are stable strings. When a step repeats in a loop, add a suffix, as `dead-letter-reply-classification-after-lease-${attempt}` does.
- Use `step.sleepUntil` for a wait that depends on a database lease. Do not sleep inside a step.
- Inject the clock as `now: () => Date` (see `createAcceptReply` in `accept-reply.ts`) so a test can fix it.

## Retries

Set `retries` explicitly on every function. Existing event-driven workers use 0, 2, 3, 5 and 8. Choose from the cost of repeating the work:

- `0`: a paid or non-repeatable provider call that must never be issued twice, with `onFailure` dead-lettering at once. See the doc comment on `createExecuteSourcingRun`.
- `2` or `3`: costly provider or model calls where a repeat is safe but not free.
- `5`: database-backed workers with idempotent claims. This is the usual value.
- `8`: the outbox dispatchers and sweeps, whose retry is cheap.

Write the reason in the doc comment. A reviewer should not have to infer it.

## Concurrency

Set `concurrency` explicitly.

- Event-driven worker: an array of a global limit and a per-key limit, such as `[{ limit: 4 }, { key: "event.data.companyId", limit: 2 }]`.
- Key choice:
  - `event.data.recordId` with limit 1 makes a duplicate delivery wait for the first (`send-triage-reply.ts`).
  - `event.data.roleId` or `event.data.companyId` stops one tenant from holding every slot, and serialises work that races a one-active-run index.
  - Key only on an envelope field that the event's schema pins to a non-null value.
- Cron or sweep: `concurrency: 1`.
- The registry `lane` does not throttle. Only this setting does.

## Throw or return

- Throw to spend a retry: a database failure, a timeout, a rate limit, a stale lease that should be retried.
- Return for every terminal outcome: a refusal, invalid output, missing configuration, `stale`, `not_found`, `already_done`. No retry is spent and the run completes cleanly.
- Record a retryable failure in PostgreSQL first, then throw. The throw only asks for the next attempt.
- `NonRetriableError` is for an event that can never succeed, such as an envelope that no longer parses (`enrich-campaign-member.ts`).
- Gate-off is a return, not a throw: the function answers `not_enabled` or fails closed with a `configuration_unavailable` code, using the `unavailable*` adapter (`send-triage-reply.ts`, `route.ts`).
- Suppression, authorization, approval and state-transition checks fail closed. Do not add a bypass to make a test pass.

## Busy leases

When a claim finds a live lease, the port answers `busy` with `retryAt`. Throw `RetryAfterError` so Inngest waits until the lease lapses:

```ts
throw new RetryAfterError("example_claim_busy", afterLease(attempt.retryAt));
```

`afterLease` adds one second to `retryAt`. Name the message with a stable code. Test that the model or provider is not reached while busy.

## onFailure

`onFailure` runs once, after retries are exhausted. It receives the original event as `event.data.event.data`, never the claim token.

- Re-parse the original envelope with `safeParse`. If it no longer parses, return `not_found`. Never guess a record id.
- Dead-letter inside `step.run`, so the write is a recorded step.
- If the dead-letter port answers `busy` (a live lease), wait with `step.sleepUntil` and try again, as `settleReplyClassificationFailure` does. A claimant that finishes during the wait wins.
- Some workers leave the row for a reconciliation sweep instead. `send-triage-reply.ts` logs `triage_reply_send_retries_exhausted` and returns `left_for_reconciliation`, because only the next claim can settle an ambiguous send. Say which design you chose and why.
- Export the handler's logic as named functions. The test engine cannot reach the derived `-failure` function.

## Triggers and crons

- Event trigger: `eventType(name, { schema, version: "1" })` with the envelope schema from `@provena/contracts`. Pass the typed event in `triggers`.
- Cron: `cron("17 * * * *")` from `inngest`. Existing crons are intervals (`*/5 * * * *`) or a fixed minute (`17 * * * *`, `17 2 * * *`). A cron plus an event is 2 triggers in the inventories.
- A wake event that carries no schema, such as `provena/outbox.scan.requested.v1`, is declared as a plain `{ event: "..." }` object. See the comment above `outboxScanRequestedTrigger` in `outbox-dispatcher.ts`.

## Size and time limits

- `apps/workflows/src/inngest/client.ts` sets `checkpointing: { maxRuntime: "240s" }`, and `route.ts` exports `maxDuration = 300`.
- A loop inside one step keeps a wall-time budget under 240 seconds. The dispatcher uses `runBudgetMilliseconds = 200_000` and leaves the remainder to the next cron run.
- Keep every drain loop bounded by a batch count or deadline, as `redact-webhook-payloads.ts` does.
