# Event vocabulary and diagnostic line formats

Every structured log line has an `event` field (pino `messageKey`, set in
`packages/observability/src/index.ts`) plus fields from the table row for that
event. Every line also carries `service`, `environment`, `app_version`, `level`
and the async context `correlation_id` and `request_id` when one is active,
and `trace_id` and `span_id` when an OpenTelemetry span is active.

## Contents

- How to search
- Common fields
- Web events
- Workflow lifecycle events
- Outbox and dead-letter events
- Provider and domain events
- Opaque error names
- Local script diagnostic lines
- Readiness responses
- Read failure categories

## How to search

- Locally, logs go to the terminal that runs `pnpm dev` (pretty-printed, one
  line each, `pino-pretty` in `createLogger`). Hosted logs are JSON. In either
  form, search for the event name as a plain word.
- To follow one request, search the `correlation_id` value. To follow one
  Inngest run, search the `run_id` value from a `workflow_*` line.
- To count a failure class, search the event name and then the closed value,
  for example `readiness_failed` then `schema_incompatible`.
- `LOG_LEVEL` accepts `debug`, `info` or `warn` only (`logLevel` in
  `apps/web/src/observability.ts`). Anything else falls back to `info`.
  `.env.example` sets `debug` for local work.
- A missing line is evidence only if the level and the code path allow it.
  Success reads of `sourcing_read` are sampled at 1 in 16 in hosted
  environments and always logged locally
  (`sourcingReadSuccessSampleRate`, `apps/web/src/observability.ts`).

## Common fields

| Field                        | Meaning                                                                       |
| ---------------------------- | ----------------------------------------------------------------------------- |
| `correlation_id`             | Request or loader id. Inside an Inngest handler it equals the Inngest run id. |
| `request_id`                 | Header-supplied or generated request id.                                      |
| `inngest_run_id`             | Present inside Inngest handlers.                                              |
| `outbox_event_id`            | `app.outbox_events.id`. Also the Inngest event id on publish.                 |
| `record_id`, `send_id`       | The business row the event is about.                                          |
| `outcome`, `reason_code`     | Closed vocabulary result. Search these, not free text.                        |
| `error_code`, `failure_code` | Closed redacted failure class.                                                |
| `trace_id`, `span_id`        | OpenTelemetry ids from the active span.                                       |

`packages/application/src/telemetry.ts` is the one place that decides which
fields a provider, outbox or webhook record may carry. Read it before adding a
field.

## Web events

| Event                                                   | Emitted in                                                                     | Fields                                                                                                                                                |
| ------------------------------------------------------- | ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `readiness_failed`                                      | `apps/web/src/app/api/ready/route.ts`                                          | `reason`: `initializing`, `database_unreachable`, `schema_incompatible`                                                                               |
| `sourcing_read`                                         | `apps/web/src/lib/sourcing-read-diagnostics.ts`                                | `operation`, `stage`, `outcome`, `category`, `code`, `elapsed_ms`, `schema_paths`, `loader_correlation_id`, `sql_count_so_far`, `handle_count_so_far` |
| `triage_read_failed`                                    | `apps/web/src/features/triage/triage-read.ts`, `triage-filter-options-data.ts` | `correlation_id`, `operation`, `failure_stage`, `category`, `code`                                                                                    |
| `triage_read_refused`                                   | `apps/web/src/features/triage/triage-read.ts`                                  | `correlation_id`, `operation`, `outcome`                                                                                                              |
| `triage_command_failed`                                 | `apps/web/src/features/triage/triage-command-runner.server.ts`                 | `correlation_id`, `operation`. The error itself is never logged.                                                                                      |
| `sending_orders_check_unverified`                       | `apps/web/src/lib/workflows/sending-orders-client.ts`                          | `correlation_id`, `mode`, `failure_code`, optional `status`                                                                                           |
| `agent_company_lookup_unavailable`                      | `apps/web/src/lib/workflows/company-lookup-client.ts`                          | `correlation_id`, `failure_code`, optional `status`                                                                                                   |
| `slack_ingress`                                         | `apps/web/src/app/api/slack/events/handler.ts`                                 | `event_type`, `outcome`, `reason`, `elapsed_ms`                                                                                                       |
| `slack_directory_call`                                  | `apps/web/src/features/companies/slack-channel-actions.ts`                     | Slack call record: method, ok, error token, elapsed                                                                                                   |
| `a2_outbox_wake_not_scheduled`, `a2_outbox_wake_failed` | `apps/web/src/server/a2-outbox-wake.ts`                                        | `correlation_id`, `outbox_event_id`, `failure_code`. The wake is best effort; the cron still dispatches.                                              |

## Workflow lifecycle events

Emitted for every Inngest function by
`apps/workflows/src/inngest/observability-middleware.ts`.

| Event                | Level | Meaning                                                                           |
| -------------------- | ----- | --------------------------------------------------------------------------------- |
| `workflow_started`   | info  | An attempt began.                                                                 |
| `workflow_completed` | info  | The attempt finished without throwing.                                            |
| `workflow_retrying`  | warn  | The attempt threw and Inngest will retry.                                         |
| `workflow_failed`    | error | The final attempt threw. The error also goes to Sentry with an `inngest` context. |

Fields: `function_id`, `function_name`, `run_id`, `attempt`, optional
`max_attempts` and `request_id`, and `final_attempt` on the two failure events.
The thrown error is not logged here.

## Outbox and dead-letter events

| Event                                        | Emitted in                                                      | Fields                                                                                                 |
| -------------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `outbox_event_dispatched`                    | `apps/workflows/src/inngest/outbox-dispatcher.ts`               | `outbox_event_id`, `event_name`, `outcome`, `error_code`                                               |
| `outbox_dispatch_completed`                  | same                                                            | `claimed_count`, `published_count`, `retry_scheduled_count`, `dead_lettered_count`, `claim_lost_count` |
| `a2_outbox_dispatch_completed`               | `apps/workflows/src/inngest/a2-outbox-dispatcher.ts`            | same counts                                                                                            |
| `a3_company_brain_outbox_dispatch_completed` | `apps/workflows/src/inngest/company-brain-outbox-dispatcher.ts` | same counts plus `recovered_count`                                                                     |
| `triage_reply_send_retries_exhausted`        | `apps/workflows/src/inngest/send-triage-reply.ts`               | `send_id`. The send is left for the reconcile sweep, not retried.                                      |
| `provision_slack_channel_dead_lettered`      | `apps/workflows/src/inngest/provision-slack-channel.ts`         | `record_id`, `outcome`                                                                                 |
| `invite_slack_channel_member_dead_lettered`  | `apps/workflows/src/inngest/invite-slack-channel-member.ts`     | `record_id`, `invite_kind`, `outcome`                                                                  |

`outcome` on `outbox_event_dispatched` is one of `published`,
`retry_scheduled`, `dead_lettered`, `claim_lost`
(`packages/application/src/outbox-dispatch.ts`). When it is `dead_lettered`,
`error_code` is one of the three plans in
`packages/domain/src/outbox-dispatch.ts`: `outbox_permanent_failure`,
`outbox_attempt_budget_exhausted`, `outbox_eligibility_window_exhausted`. When
it is `retry_scheduled`, `error_code` is the attempt's failure class.

Failure classes at dispatch. The class is stored on the row as
`last_error_code`; the log line shows the plan reason once a row dead-letters.
A dead letter also opens an `app.operator_tasks` row of type `provider_failure`
with `dedupe_key = 'outbox_event:<id>'`.

- `unknown_event_type`, `unsupported_schema_version`, `invalid_event_payload`,
  `event_payload_contains_personal_data`: the stored row failed the registry
  in `packages/contracts/src/outbox-events.ts`. Permanent.
- `inngest_unauthorized` (HTTP 401 or 403) and `inngest_rejected` (other 4xx
  except 408, 409, 425, 429): permanent. `inngest_unavailable`: retryable.
  From `apps/workflows/src/inngest/outbox-publisher.ts`.
- `publisher_unavailable`: the publisher threw. Retryable.
- `publication_acknowledgment_lost`: the send was accepted but the row was not
  marked. It is sent again under the same event id.

## Provider and domain events

| Event                                                                                                                                              | Emitted in                                                                                                                                                                       |
| -------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `slack_call`                                                                                                                                       | `apps/workflows/src/lib/slack.ts`: `method`, `ok`, `error`, `elapsed_ms`                                                                                                         |
| `sending_infrastructure_call`, `sending_campaign_call`, `sending_campaign_readback_mismatch`                                                       | `apps/workflows/src/lib/sending-infrastructure.ts` and `sending-history.ts`, `sending-day-control.ts`                                                                            |
| `triage_reply_send_call`, `triage_reply_drill`                                                                                                     | `apps/workflows/src/lib/triage-reply-send.ts`                                                                                                                                    |
| `sending_orders_request_completed`                                                                                                                 | `apps/workflows/src/app/api/internal/sending-orders/route.ts`                                                                                                                    |
| `agent_company_lookup_completed`                                                                                                                   | `apps/workflows/src/app/api/internal/company-lookup/route.ts`: `outcome`, `reason`, `status`, `company_count`, `dropped_count`, `cost_recorded`                                  |
| `sending_webhook_delivery`, `sending_webhook_redaction`                                                                                            | `process-webhook-inbox.ts`, `redact-webhook-payloads.ts`                                                                                                                         |
| `slack_inbox_delivery`                                                                                                                             | `process-slack-inbox.ts`                                                                                                                                                         |
| `slack_channel_effect`, `slack_channel_provision_completed`, `slack_channel_invite_completed`                                                      | `packages/application/src/slack-channel-provisioning.ts` names; logged by the Slack functions                                                                                    |
| `sending_sync_completed`, `sending_sync_effect`, `sending_sync_observation`, `sending_sync_probe`, `sending_sync_read_failed`                      | `packages/application/src/sync-sending-infrastructure.ts` names; logged by `reconcile-provider.ts`                                                                               |
| `role_sending_provision_completed`, `role_sending_provision_effect`                                                                                | `packages/application/src/provision-role-sending.ts` names; logged by `provision-role-sending.ts`                                                                                |
| `provider_reconcile_completed`, `enrichment_discovery_completed`, `enrichment_recovery_completed`, `mailbox_health_evaluation_completed`           | `reconcile-provider.ts`                                                                                                                                                          |
| `reconcile_sending_completed`, `release_sends_completed`, `provider_campaign_control_completed`                                                    | `reconcile-sending.ts`, `release-sends.ts`, `provider-campaign-control.ts`                                                                                                       |
| `provision_slack_channel_completed`, `provision_role_sending_completed`, `invite_slack_channel_member_completed`, `check_slack_channels_completed` | the matching files in `apps/workflows/src/inngest/`                                                                                                                              |
| `sourcing_chat_turn_retrying`, `sourcing_chat_turn_failed`, `sourcing_chat_turn_repaired`                                                          | `respond-sourcing-chat.ts`; fields from `packages/application/src/telemetry.ts` (`correlation_id`, `job_id`, `turn_id`, `error_code`, `reason`, `tool_call_count`, `elapsed_ms`) |
| `sourcing_filtered_profile_redaction`                                                                                                              | `redact-filtered-profile-snapshots.ts`                                                                                                                                           |

A provider-effect record has `effect_name`, `provider`, `subject_id`,
`outcome`, `state`, and `reason_code` when the outcome is `ambiguous`. Outcomes
include `accepted`, `confirmed`, `in_flight`, `reconciled_absent`, `ambiguous`
and `failed` (`packages/application/src/provider-effects.ts`).

## Opaque error names

Functions wrap a driver or provider failure so Inngest, which persists the
message, stores only a stable name. The original error stays as `cause` on the
object in the process, for example
`throw new Error("outbox_dispatch_failed", { cause })` in
`apps/workflows/src/inngest/outbox-dispatcher.ts`.

Names to search for in `workflow_failed` neighbours, Inngest run output and
Sentry titles: `outbox_dispatch_failed`, `a2_outbox_dispatch_failed`,
`provider_reconcile_failed`, `mailbox_health_evaluation_failed`,
`release_sends_failed`, `provision_role_sending_failed`,
`provision_slack_channel_failed`, `invite_slack_channel_member_failed`,
`slack_channel_check_failed`, `slack_connection_probe_failed`,
`sourcing_chat_turn_retryable`, `reply_classification_retryable`,
`campaign_copy_draft_retryable`, `company_brain_generation_retryable`,
`role_brain_generation_retryable`, `message_draft_retryable`,
`sending_launch_unavailable`, `triage_reply_send_claim_busy`.

A retryable name means the application returned a retryable outcome. The
closed reason is on the matching telemetry line or in the row's
`error_code` or `last_error_code`, not in the thrown message. To see the
`cause`, reproduce in a unit test with a fake port. Do not add the cause to a
log line.

## Local script diagnostic lines

| Line                                                                                         | Source                                                                                                                                  | Reading it                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Workflow runtime check failed: check=<name> reason=<r> [stage=<s>] [step=<n>] [cause=<c>].` | `scripts/local/workflow-runtime-diagnostics.ts` (`formatWorkflowRuntimeFailure`), printed by `scripts/local/verify-workflow-runtime.ts` | `check` is one of `workflowRuntimeChecks` (for example `fresh-local-state`, `function-registry`, `outbox-dispatch`). `reason` is `deadline_exceeded`, `exit_nonzero`, `failed` or `signal`. `stage` is `prepare`, `topology`, `fixture`, `exercise` or `cleanup`. `step` names the scenario inside the stage (for `sourcing-run`, for example `checklist-judgement`) and is a lower-case identifier of at most 40 characters. `cause` is a class name plus SQLSTATE, or `withheld`. |
| `provena_workflow_runtime_failure:<stage> <cause>`                                           | child side of the same module                                                                                                           | The first complete marker line wins. Cleanup failures come second and are not the root cause.                                                                                                                                                                                                                                                                                                                                                                                       |
| `provena_worker_foundation_check:<check> expected=<e> found=<f>`                             | `scripts/local/verify-worker-database-access.ts`                                                                                        | Names the refusing check of `pnpm test:worker-foundation`. Values over 80 characters or with unsafe characters print as `withheld`.                                                                                                                                                                                                                                                                                                                                                 |
| `Prisma drift diagnostic: stage=introspection reason=<r>`                                    | `scripts/database/verify-drift.ts`                                                                                                      | `r` is `url`, `checked_schema`, `workspace`, `checked_schema_read`, `installation`, `pull_or_sanitize`, `cleanup` or `unknown`.                                                                                                                                                                                                                                                                                                                                                     |
| `Prisma drift diagnostic: stage=projection reason=<r>`                                       | same                                                                                                                                    | `r` is `nonrepeatable`, `mismatch`, `projection_validation` or `unknown`.                                                                                                                                                                                                                                                                                                                                                                                                           |
| `Prisma drift diagnostic: difference=<coordinate>` or `difference=unavailable`               | same                                                                                                                                    | One line per mismatched Prisma coordinate. Read the `schema.prisma` model it names.                                                                                                                                                                                                                                                                                                                                                                                                 |
| `Prisma drift diagnostic: stage=checked_schema reason=changed_during_run`                    | same                                                                                                                                    | `schema.prisma` changed while the check ran. Rerun.                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `Local database drift checks failed (failure: <category>).`                                  | same                                                                                                                                    | Category is one of `driftFailures`: `busy`, `cleanup`, `database`, `diff`, `docker`, `environment`, `executable`, `home`, `identity`, `inventory`, `lock`, `prisma`, `probe`, `session`, `topology`.                                                                                                                                                                                                                                                                                |
| `<Lane> concurrency failed at <stage> (<SQLSTATE>).`                                         | `scripts/local/slack-decision-concurrency.ts`                                                                                           | The code is a SQLSTATE or `verification` when none was carried.                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `The local infrastructure health check failed.`                                              | `scripts/local/health.ts`                                                                                                               | One fixed line with no reason. Check the stack in the order in the symptom table of `SKILL.md`.                                                                                                                                                                                                                                                                                                                                                                                     |
| `Enrichment integration failed at <stage>` / `exceeded <n>ms at <stage>`                     | `scripts/local/verify-workflow-runtime.ts`                                                                                              | Stage parsed from the child output tail.                                                                                                                                                                                                                                                                                                                                                                                                                                            |

The shared redaction helper for these lines is
`scripts/local/cleanup-diagnostics.ts`. `describeCaughtDiagnostic` keeps the
class name and, in order, `code`, `constraint`, `routine`, `table`, `column`,
`severity`, one `cause` deep, within 80 characters. It never reads `message`,
`detail`, `where` or `stack`. `=` is excluded from values because it is the
marker's own delimiter.

## Readiness responses

Both `/api/ready` routes return JSON and `Cache-Control: no-store`.

| Status | Body                                 | Meaning                                                                                                                                                                                  |
| ------ | ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 200    | `status: "ready"` plus schema fields | Compatible. Fields: `schemaRevision`, `minimumRuntimeSchemaRevision`, `runtimeMinimumSchemaRevision`, `runtimeMaximumSchemaRevision`, and gate booleans such as `sendingReleaseEnabled`. |
| 401    | `status: "unauthorized"`             | Missing or wrong bearer token.                                                                                                                                                           |
| 503    | `reason: "initializing"`             | Readiness config failed to load (missing or invalid variable).                                                                                                                           |
| 503    | `reason: "database_unreachable"`     | Connect, query or close threw.                                                                                                                                                           |
| 503    | `reason: "schema_incompatible"`      | The database revision window and the app window do not overlap (`evaluateSchemaCompatibility` in `packages/database/src/schema-compatibility.ts`).                                       |

`/api/health` returns `{"status":"ok"}` with no dependency check. It proves
only that the process serves requests.

## Read failure categories

`packages/application/src/read-diagnostics.ts` classifies a failed protected
read into a closed category and allow-listed code.

| Category                 | Typical code                                                                                                            |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| `connection_acquisition` | `08*`, `53300`, `57P01`-`57P03`, `ECONNREFUSED`, `ECONNRESET`, `ETIMEDOUT`, `P1001`, `P1002`, `P1008`, `P1017`, `P2024` |
| `read_timeout`           | `QUERY_READ_TIMEOUT`                                                                                                    |
| `statement_timeout`      | statement timeout on the server                                                                                         |
| `query_cancellation`     | `57014`                                                                                                                 |
| `permission`             | `42501`, `28P01`, `28000`                                                                                               |
| `schema_validation`      | declared in the type; `classifyReadFailure` never returns it, so a caller sets it explicitly                            |
| `unexpected`             | anything else; `CONFIGURATION_INVALID` with `schema_paths` naming variables such as `DATABASE_URL`                      |

`stage` is one of `acquisition`, `sql`, `mapping`, `validation`, `auth`,
`projection`, `loader`, `handle`. `outcome` is one of `success`, `failure`,
`forbidden`, `not_found`, `unavailable`, `cancelled`. A `permission` category
after a bare `pnpm db:reset` is the missing-login symptom, not a code bug.
