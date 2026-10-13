# Correlation flow

How one request or run is identified from the browser to the logs. Follow the
layers in this order. Each section says what the id is, where it is made, and
where to read it.

## Contents

- The two id spaces
- 1. Request headers
- 2. Web actions and loaders
- 3. SQL doors and durable rows
- 4. Outbox dispatch
- 5. Inngest runs
- 6. Provider calls
- 7. Logs, Sentry and traces
- Joining the id spaces
- Gaps to know about

## The two id spaces

1. SQL correlation id. A UUID made by the web layer (or a worker) and written
   to rows as `correlation_id`. It travels in the event envelope as
   `correlationId`.
2. Inngest run id. Made by Inngest for one function run. It appears as
   `run_id` on lifecycle logs and as `correlation_id` on log lines written
   inside a handler that do not set their own.

They are different values. Join them through the database, not by guessing
(see "Joining the id spaces").

## 1. Request headers

`packages/observability/src/index.ts`:

- `contextFromHeaders(headers)` reads `x-request-id` and `x-correlation-id`.
  A value is accepted only if it matches
  `^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$`. Otherwise a UUID is generated. The
  correlation id defaults to the request id.
- `runWithObservabilityContext(context, operation)` stores the context in
  `AsyncLocalStorage`. `createLogger` merges it into every line through its
  `mixin`, together with `trace_id` and `span_id` from the active
  OpenTelemetry span.
- A key set explicitly on a log call wins over the context value (pino's
  default merge strategy, `Object.assign(mixinObject, mergeObject)`).

Callers of `contextFromHeaders`:

- `apps/web/src/app/api/ready/route.ts` and
  `apps/workflows/src/app/api/ready/route.ts`.
- `apps/workflows/src/app/api/internal/sending-orders/route.ts`, which logs
  `sending_orders_request_completed` with the header's correlation id.
- `apps/web/src/lib/sourcing-read-diagnostics.ts`, which joins a
  `loader_correlation_id` to the request context for `sourcing_read` lines.

Web to workflows: `apps/web/src/lib/workflows/sending-orders-client.ts` sends
its own `correlationId` as `x-correlation-id` with the internal bearer token.
The web side logs `sending_orders_check_unverified` with the same id on
failure, so the two apps can be matched.

Server actions do not read these headers. They make their own id (next
section).

## 2. Web actions and loaders

A server action or loader makes `randomUUID()` and passes it down as
`correlationId`. Examples:

- `apps/web/src/features/roles/candidate-decision-actions.ts`: both
  `approveCandidateFromResultsAction` and `rejectCandidateFromResultsAction`
  pass `correlationId: randomUUID()` to `approveReviewedCandidate` and
  `rejectReviewedCandidate` from `@provena/application`. The actions catch
  every error and return a coarse code (`unavailable`, `conflict`, `forbidden`,
  `superseded`, `invalid`). They log nothing and do not return the id. For
  these actions the id is only recoverable from the rows it stamped.
- `apps/web/src/features/triage/triage-command-runner.server.ts`:
  `runTriageCommand` makes the id, passes it to the command, and on a throw
  logs `triage_command_failed` with the id and the operation name.
- `apps/web/src/features/triage/triage-read.ts`: the screen gets
  `{ status: "unavailable", correlationId }`. The same id is on the
  `triage_read_failed` or `triage_read_refused` line.

Other actions that make ids the same way are under `apps/web/src/features/`
(`company-brain`, `companies`, `outreach`, `tasks`). Read the action to see
whether it logs.

Errors in this layer are coarse on purpose. A failed call returns a closed
code to the screen. The diagnosis lives in the application outcome, the SQL
row, or a content-free log line, not in the thrown error.

## 3. SQL doors and durable rows

Writes go through `private.*` functions (the "doors") that take the id as an
argument. Example, candidate approval:

- Caller: `packages/database/src/candidate-review-repository.ts` (the
  `select ... from private.approve_reviewed_candidate(...)` statement passes
  `${command.correlationId}::uuid` as `p_correlation_id`).
- Signature: `private.approve_reviewed_candidate(p_actor_member_id uuid,
p_actor_auth_user_id uuid, p_role_id uuid, p_run_id uuid, p_result_id uuid,
p_candidacy_id uuid, p_profile_snapshot_id uuid, p_strategy_version_id uuid,
p_expected_lock_version bigint, p_expected_review_disposition text,
p_idempotency_key uuid, p_correlation_id uuid, p_context jsonb,
p_reason_codes text[], p_reason_catalog_version integer, p_reason_text text,
p_criterion_corrections jsonb)` in
  `supabase/migrations/20261013071000_drop_reasonless_approve_wrappers.sql`.
- It returns `outcome` and `receipt_json`. Outcomes such as `approved`,
  `replayed`, `actor_forbidden`, `run_superseded`, `idempotency_conflict`,
  `state_conflict` and `evidence_conflict` are the first thing to read. A
  refusal is the fail-closed design working, not a bug to bypass.
- Stamping: the original body in
  `supabase/migrations/20260921200113_approve_reviewed_candidate.sql` passes
  the id to `private.transition_candidate` and writes it to an
  `app.audit_events` row with action `candidate_review.approved`.

Tables that carry `correlation_id` (see
`supabase/migrations/20260830020852_create_v1_product_schema_baseline.sql`):
`app.audit_events`, `app.outbox_events`, `app.job_runs`, plus later tables such
as `app.triage_reply_sends`, `app.webhook_inbox` and the sending effect
admission tables. `app.audit_events` also has `request_id`.

Idempotency keys are separate from correlation ids. A retry of the same user
intent reuses the idempotency key and gets `replayed`. A new correlation id per
call is normal.

Read these rows with `references/state-inspection.md`.

## 4. Outbox dispatch

A door that needs background work inserts an `app.outbox_events` row in the
same transaction. It holds `event_type`, `correlation_id`,
`payload_schema_version`, a validated envelope in `payload_json`, and
`status` (`pending`, `processing`, `succeeded`, `failed`, `dead_lettered`,
`cancelled`).

Dispatchers in `apps/workflows/src/inngest/`:

- `outbox-dispatcher.ts`: function id `dispatch-outbox-v1`, cron every minute
  and on `provena/outbox.scan.requested.v1`.
- `a2-outbox-dispatcher.ts`: `dispatch-a2-outbox-v1`.
- `company-brain-outbox-dispatcher.ts`: `dispatch-a3-company-brain-outbox-v1`.

They claim rows under a lease (`claim_token`, `lease_expires_at`), validate the
event against `packages/contracts/src/outbox-events.ts`, publish with
`inngest.send` (`outbox-publisher.ts`), and mark the row. The Inngest event id
is the outbox row id. The envelope
(`outboxEventEnvelopeSchema`) holds only UUIDs and `schemaVersion`:
`correlationId`, `recordId`, `outboxEventId`, `causationId`, `companyId`,
`roleId`, `candidacyId`. No bodies.

The web app can nudge the scan after commit
(`apps/web/src/server/a2-outbox-wake.ts`, logs `a2_outbox_wake_failed` or
`a2_outbox_wake_not_scheduled`). Failure there delays dispatch by up to a
minute. It does not lose the event, because the row is already committed.

Per-row result: `outbox_event_dispatched` with `outbox_event_id`,
`event_name`, `outcome`, `error_code`. A dead letter also raises an operator
alert keyed `outbox_event:<id>`.

## 5. Inngest runs

`apps/workflows/src/inngest/client.ts` installs
`WorkflowObservabilityMiddleware` and `workflowsLogger`.
`apps/workflows/src/inngest/observability-middleware.ts`:

- `onRunStart`, `onRunComplete`, `onRunError` log `workflow_started`,
  `workflow_completed`, `workflow_retrying` (not final attempt) and
  `workflow_failed` (final attempt). Fields: `function_id`, `function_name`,
  `run_id`, `attempt`, `max_attempts`, `request_id`, `final_attempt`.
- On the final failure it also calls `Sentry.captureException(error)` inside a
  scope that sets context `inngest` to those same fields.
- `wrapFunctionHandler` runs the handler inside
  `runWithObservabilityContext` with `correlation_id = runId`,
  `inngest_run_id = runId` and `request_id = requestId ?? runId`.

So inside a handler, any log line that does not set `correlation_id` shows the
run id. Lines that set it from the envelope, such as the `sourcing_chat_turn_*`
lines in `respond-sourcing-chat.ts`, show the SQL correlation id.

Local run inspection: the Inngest Dev Server at `http://127.0.0.1:8288`,
started by `pnpm dev:inngest` (also part of `pnpm dev`;
`scripts/local/inngest-dev.ts` runs it in Docker and points it at
`http://127.0.0.1:3001/api/inngest`). It shows events, runs, steps and retry
attempts. Event data is non-sensitive by contract. Step outputs may not be, so
read status, attempt and step names, and do not paste outputs. If no run starts
after an event is sent, check function registration first. The
`function-registry` and `inngest-dev-server-ready` checks in
`scripts/local/workflow-runtime-diagnostics.ts` exist for that case.

## 6. Provider calls

Provider side effects follow claim, call outside any transaction, then
reconcile (`packages/application/src/provider-effects.ts`). The claim is a row
in `app.idempotency_records` with scope `provider_effect:<provider>`. Adapters
record call telemetry through ports, logged as `slack_call`,
`sending_infrastructure_call`, `sending_campaign_call`,
`triage_reply_send_call` (method, ok, closed error token, elapsed time). A
lost response leaves the claim held and marks it ambiguous. Reconciliation
settles it. Do not retry by hand.

## 7. Logs, Sentry and traces

- Logs: `workflowsLogger` and `webLogger`
  (`apps/workflows/src/observability.ts`, `apps/web/src/observability.ts`)
  call `createLogger` with `service` `provena-workflows` or `provena-web`.
- Sentry: each app's `sentry.server.config.ts` sets
  `beforeSend: scrubSentryEvent`, `sendDefaultPii: false`, `enableLogs: true`
  and `Sentry.pinoIntegration()`. `instrumentation.ts` exports
  `onRequestError = Sentry.captureRequestError`. Sentry is enabled only when
  `SENTRY_DSN` is non-empty, so a local run sends nothing.
- Traces: both `instrumentation.ts` files call `registerOTel` with Prisma
  instrumentation. Export is configured only when
  `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` and `OTEL_EXPORTER_OTLP_HEADERS` are
  set. Use `trace_id` from a log line to find the trace.
- If a Sentry MCP server is attached (tool names start with `mcp__Sentry__`),
  use it for issue and trace metadata only: titles, counts, first and last
  seen, release, `trace_id`, function id. Do not paste event payloads,
  breadcrumbs or request data into the conversation or a file. Follow
  `references/evidence-hygiene.md`.

## Joining the id spaces

From a SQL correlation id to an Inngest run:

1. Find the outbox row: `app.outbox_events` by `correlation_id`. Note its `id`
   (the Inngest event id) and `status`.
2. Find the job: `app.job_runs` by `correlation_id`, or by
   `workflow_outbox_event_id` equal to the outbox row id. `inngest_run_id` is
   filled only by some doors (for example Company Brain generation in
   `supabase/migrations/20260903230000_activate_company_brain_generation.sql`)
   and can be null.
3. When the run id is null, search the logs for the function's own events by
   `record_id` or `outbox_event_id`, or open the event in the Dev Server
   locally and read its run.

From an Inngest run id back to SQL: `app.job_runs.inngest_run_id` where it is
recorded, then its `correlation_id` and `subject_id`.

## Gaps to know about

- A server action that swallows errors leaves no log line. Read the rows.
- `workflow_*` lines carry `run_id` and do not carry the SQL correlation id.
- `sourcing_read` lines carry two ids: the request `correlation_id` and the
  loader's own `loader_correlation_id`.
- The thrown error of a wrapped failure is not in any log. See "Opaque error
  names" in `references/event-vocabulary.md`.
