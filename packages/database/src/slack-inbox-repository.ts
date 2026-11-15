import {
  slackInviteEventKinds,
  type SlackInboxIntakePort,
  type SlackInboxProcessingPort,
  type SlackInviteEventOutcome,
} from "@provena/application";

export type SlackInboxQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

export interface SlackInboxStore
  extends SlackInboxIntakePort, SlackInboxProcessingPort {}

export type SlackInboxRepositoryErrorCode =
  "invalid_input" | "invalid_result" | "query_failed";

export class SlackInboxRepositoryError extends Error {
  readonly code: SlackInboxRepositoryErrorCode;

  constructor(code: SlackInboxRepositoryErrorCode) {
    super(`Slack inbox repository failure: ${code}.`);
    this.name = "SlackInboxRepositoryError";
    this.code = code;
  }
}

type ErrorFactory = (code: SlackInboxRepositoryErrorCode) => Error;
const defaultErrorFactory: ErrorFactory = (code) =>
  new SlackInboxRepositoryError(code);
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const shaPattern = /^[0-9a-f]{64}$/u;
/** `event.type`, optionally `message:<subtype>`; both halves are Slack tokens. */
const eventTypePattern = /^[a-z][a-z0-9_]{0,63}(?::[a-z][a-z0-9_]{0,63})?$/u;
/** Slack's `event_id`, as `private.accept_slack_event` bounds it. */
const slackEventIdPattern = /^[A-Za-z0-9._-]{1,64}$/u;
/** The id shapes `private.record_slack_invite_event` enforces, refused here first. */
const slackTeamIdPattern = /^[TE][A-Z0-9]{1,31}$/u;
const slackChannelIdPattern = /^[CG][A-Z0-9]{1,31}$/u;
const slackUserIdPattern = /^[UW][A-Z0-9]{1,31}$/u;
const workerPattern = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/u;
const errorPattern = /^[a-z0-9][a-z0-9_]{0,63}$/u;
const inviteOutcomes: readonly SlackInviteEventOutcome[] = Object.freeze([
  "ignored_bot",
  "ignored_retired",
  "recorded",
  "unmatched",
]);

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function uuid(value: unknown): string | null {
  return typeof value === "string" && uuidPattern.test(value)
    ? value.toLowerCase()
    : null;
}

function slackId(pattern: RegExp, value: unknown): string | null {
  return typeof value === "string" && pattern.test(value) ? value : null;
}

function date(value: unknown): value is Date {
  return value instanceof Date && Number.isFinite(value.valueOf());
}

async function query(
  createError: ErrorFactory,
  run: () => Promise<unknown>,
): Promise<unknown> {
  try {
    return await run();
  } catch {
    throw createError("query_failed");
  }
}

function oneRow(
  rows: unknown,
  createError: ErrorFactory,
): Record<string, unknown> {
  if (!Array.isArray(rows) || rows.length !== 1 || !record(rows[0])) {
    throw createError("invalid_result");
  }
  return rows[0];
}

/**
 * The Slack half of `app.webhook_inbox`. Accept runs as the web role from the
 * ingress route; claim, finalize, failure and the channel-event command run as
 * the worker role from `process-slack-inbox-v1`. Slack ids cross as opaque
 * strings the database validates again; nothing here reads a person.
 */
export function createSlackInboxRepository(
  execute: SlackInboxQueryExecutor,
  createError: ErrorFactory = defaultErrorFactory,
): SlackInboxStore {
  return Object.freeze({
    async acceptSlackEvent(
      input: Parameters<SlackInboxIntakePort["acceptSlackEvent"]>[0],
    ) {
      const correlationId = uuid(input.correlationId);
      const externalEventId = slackId(
        slackEventIdPattern,
        input.externalEventId,
      );
      if (
        correlationId === null ||
        externalEventId === null ||
        !date(input.receivedAt) ||
        !shaPattern.test(input.payloadSha256) ||
        !eventTypePattern.test(input.eventType)
      ) {
        throw createError("invalid_input");
      }
      const rows = await query(
        createError,
        () => execute`
        select
          accepted.outcome,
          accepted.webhook_inbox_id::text as "webhookInboxId",
          accepted.outbox_event_id::text as "outboxEventId"
        from private.accept_slack_event(
          ${input.eventType}::pg_catalog.text,
          ${externalEventId}::pg_catalog.text,
          ${input.payload}::pg_catalog.jsonb,
          ${input.payloadSha256}::pg_catalog.text,
          ${input.receivedAt}::pg_catalog.timestamptz,
          ${correlationId}::pg_catalog.uuid
        ) as accepted
      `,
      );
      const row = oneRow(rows, createError);
      if (
        row.outcome === "connection_not_found" ||
        row.outcome === "not_client_channel"
      ) {
        return Object.freeze({ outcome: row.outcome });
      }
      const webhookInboxId = uuid(row.webhookInboxId);
      if (webhookInboxId === null) throw createError("invalid_result");
      if (row.outcome === "duplicate") {
        return Object.freeze({ outcome: "duplicate" as const, webhookInboxId });
      }
      const outboxEventId = uuid(row.outboxEventId);
      if (row.outcome !== "accepted" || outboxEventId === null) {
        throw createError("invalid_result");
      }
      return Object.freeze({
        outcome: "accepted" as const,
        outboxEventId,
        webhookInboxId,
      });
    },

    async claimSlackEvents(
      input: Parameters<SlackInboxProcessingPort["claimSlackEvents"]>[0],
    ) {
      const claimToken = uuid(input.claimToken);
      if (
        claimToken === null ||
        !Number.isInteger(input.batchSize) ||
        input.batchSize < 1 ||
        input.batchSize > 25 ||
        input.leaseSeconds !== 300 ||
        !workerPattern.test(input.workerId) ||
        !date(input.now)
      ) {
        throw createError("invalid_input");
      }
      const rows = await query(
        createError,
        () => execute`
        select
          claimed.webhook_inbox_id::text as "id",
          claimed.provider_connection_id::text as "providerConnectionId",
          claimed.provider,
          claimed.event_type as "eventType",
          claimed.payload_json as "payload",
          claimed.attempt_count as "attemptCount",
          claimed.correlation_id::text as "correlationId",
          claimed.received_at as "receivedAt"
        from private.claim_webhook_deliveries(
            'slack'::pg_catalog.text,
            ${input.workerId}::pg_catalog.text,
            ${input.batchSize}::pg_catalog.int4,
            ${input.leaseSeconds}::pg_catalog.int4,
            ${claimToken}::pg_catalog.uuid,
            ${input.now}::pg_catalog.timestamptz
          ) as claimed
      `,
      );
      if (!Array.isArray(rows) || rows.length > input.batchSize) {
        throw createError("invalid_result");
      }
      return Object.freeze(
        rows.map((value) => {
          if (!record(value)) throw createError("invalid_result");
          const id = uuid(value.id);
          const providerConnectionId = uuid(value.providerConnectionId);
          const correlationId = uuid(value.correlationId);
          if (
            id === null ||
            providerConnectionId === null ||
            correlationId === null ||
            value.provider !== "slack" ||
            typeof value.eventType !== "string" ||
            !Number.isInteger(value.attemptCount) ||
            (value.attemptCount as number) < 1 ||
            !date(value.receivedAt)
          ) {
            throw createError("invalid_result");
          }
          return Object.freeze({
            attemptCount: value.attemptCount as number,
            claimToken,
            correlationId,
            eventType: value.eventType,
            id,
            payload: value.payload,
            provider: "slack" as const,
            providerConnectionId,
            receivedAt: value.receivedAt,
          });
        }),
      );
    },

    async finalizeSlackEvent(
      input: Parameters<SlackInboxProcessingPort["finalizeSlackEvent"]>[0],
    ) {
      const id = uuid(input.id);
      const claimToken = uuid(input.claimToken);
      if (id === null || claimToken === null || !date(input.now)) {
        throw createError("invalid_input");
      }
      const rows = await query(
        createError,
        () => execute`
        select finalized.outcome
        from private.finalize_webhook_delivery(
          ${id}::pg_catalog.uuid,
          ${claimToken}::pg_catalog.uuid,
          ${input.outcome}::pg_catalog.text,
          ${input.now}::pg_catalog.timestamptz
        ) as finalized
      `,
      );
      const row = oneRow(rows, createError);
      if (row.outcome !== "finalized" && row.outcome !== "claim_lost") {
        throw createError("invalid_result");
      }
      return row.outcome;
    },

    async recordSlackEventFailure(
      input: Parameters<SlackInboxProcessingPort["recordSlackEventFailure"]>[0],
    ) {
      const id = uuid(input.id);
      const claimToken = uuid(input.claimToken);
      if (
        id === null ||
        claimToken === null ||
        !errorPattern.test(input.errorCode) ||
        !date(input.now) ||
        (input.nextAttemptAt !== null && !date(input.nextAttemptAt))
      ) {
        throw createError("invalid_input");
      }
      const rows = await query(
        createError,
        () => execute`
        select failed.outcome
        from private.record_webhook_failure(
          ${id}::pg_catalog.uuid,
          ${claimToken}::pg_catalog.uuid,
          ${input.errorCode}::pg_catalog.text,
          ${input.deadLetter}::pg_catalog.bool,
          ${input.nextAttemptAt}::pg_catalog.timestamptz,
          ${input.now}::pg_catalog.timestamptz
        ) as failed
      `,
      );
      const row = oneRow(rows, createError);
      if (row.outcome !== "recorded" && row.outcome !== "claim_lost") {
        throw createError("invalid_result");
      }
      return row.outcome;
    },

    async recordSlackInviteEvent(
      input: Parameters<SlackInboxProcessingPort["recordSlackInviteEvent"]>[0],
    ) {
      const correlationId = uuid(input.correlationId);
      const installationTeamId = slackId(
        slackTeamIdPattern,
        input.installationTeamId,
      );
      const channelExternalId = slackId(
        slackChannelIdPattern,
        input.channelExternalId,
      );
      const externalUserId =
        input.externalUserId === null
          ? null
          : slackId(slackUserIdPattern, input.externalUserId);
      const externalTeamId =
        input.externalTeamId === null
          ? null
          : slackId(slackTeamIdPattern, input.externalTeamId);
      if (
        correlationId === null ||
        installationTeamId === null ||
        channelExternalId === null ||
        (input.externalUserId !== null && externalUserId === null) ||
        (input.externalTeamId !== null && externalTeamId === null) ||
        !slackInviteEventKinds.includes(input.kind)
      ) {
        throw createError("invalid_input");
      }
      const rows = await query(
        createError,
        () => execute`
        select
          recorded.outcome,
          recorded.slack_channel_id::text as "slackChannelId"
        from private.record_slack_invite_event(
          ${installationTeamId}::pg_catalog.text,
          ${channelExternalId}::pg_catalog.text,
          ${input.kind}::pg_catalog.text,
          ${externalUserId}::pg_catalog.text,
          ${externalTeamId}::pg_catalog.text,
          ${correlationId}::pg_catalog.uuid
        ) as recorded
      `,
      );
      const row = oneRow(rows, createError);
      const outcome = inviteOutcomes.find((value) => value === row.outcome);
      const slackChannelId =
        row.slackChannelId === null ? null : uuid(row.slackChannelId);
      if (
        outcome === undefined ||
        (row.slackChannelId !== null && slackChannelId === null)
      ) {
        throw createError("invalid_result");
      }
      return Object.freeze({ outcome, slackChannelId });
    },
  });
}
