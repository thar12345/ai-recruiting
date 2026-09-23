import {
  isValidSlackChannelId,
  isValidSlackChannelMemberInviteSettlement,
  isValidSlackChannelObservation,
  isValidSlackChannelRequestSettlement,
  isValidSlackConnectionProbe,
  isValidSlackLabel,
  isValidSlackTeamId,
  isValidSlackUserId,
  isValidSlackUuid,
  type SlackChannelObservationResult,
  type SlackChannelRequestIntent,
  type SlackChannelRequestSettlementResult,
  type SlackChannelToCheck,
  type SlackChannelWorkerStore,
  type SlackChannelWorkerView,
  type SlackConnectionProbeResult,
} from "@provena/application";
import { isSlackChannelRequestStatus } from "@provena/domain";

export type SlackChannelQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

/**
 * `invalid_input` is refused before any query runs, `invalid_result` means the
 * database answered with a shape the adapter will not trust, and
 * `query_failed` is the query itself failing, which includes the function
 * refusing the write. A caller that retries an outage must not retry a
 * rejected input, so the three are kept apart.
 */
export type SlackChannelRepositoryErrorCode =
  "invalid_input" | "invalid_result" | "query_failed";

export class SlackChannelRepositoryError extends Error {
  readonly code: SlackChannelRepositoryErrorCode;

  constructor(code: SlackChannelRepositoryErrorCode) {
    super(`Slack channel repository failure: ${code}.`);
    this.name = "SlackChannelRepositoryError";
    this.code = code;
  }
}

type ErrorFactory = (code: SlackChannelRepositoryErrorCode) => Error;

const defaultErrorFactory: ErrorFactory = (code) =>
  new SlackChannelRepositoryError(code);

const maximumInteger = 2_147_483_647;
const maximumEmailLength = 320;
const maximumPendingMemberInvites = 20;

const requestKeys = Object.freeze([
  "companyId",
  "correlationId",
  "failureCode",
  "id",
  "inviteEmail",
  "replacesChannelId",
  "requestedName",
  "schemaVersion",
  "slackChannelId",
  "status",
]);
const channelKeys = Object.freeze([
  "channelExternalId",
  "companyId",
  "healthReason",
  "id",
  "installationTeamId",
  "inviteId",
  "inviteState",
  "invitedEmail",
  "pendingMemberUserIds",
  "retired",
  "schemaVersion",
  "status",
]);
const listingKeys = Object.freeze(["channels", "schemaVersion"]);
const listedKeys = Object.freeze([
  "channelExternalId",
  "id",
  "installationTeamId",
]);
/** The one document shape each worker read speaks; a later version is refused, not guessed at. */
const documentSchemaVersion = 1;
const settledKeys = Object.freeze([
  "outcome",
  "reRequestedDeliveryCount",
  "slackChannelId",
]);
const observedKeys = Object.freeze([
  "outcome",
  "reRequestedDeliveryCount",
  "transitioned",
]);
const outcomeKeys = Object.freeze(["outcome"]);
const probedKeys = Object.freeze(["outcome", "reRequestedDeliveryCount"]);
const loadedKeys = Object.freeze(["loaded"]);

const settlementOutcomes: ReadonlySet<string> = new Set([
  "already_settled",
  "created",
  "failed",
  "installation_missing",
  "not_found",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]) {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return (
    actual.length === expected.length &&
    actual.every((key, index) => key === expected[index])
  );
}

async function runQuery(
  createError: ErrorFactory,
  query: () => Promise<unknown>,
): Promise<unknown> {
  try {
    return await query();
  } catch {
    throw createError("query_failed");
  }
}

function readRows(
  createError: ErrorFactory,
  rows: unknown,
  keys: readonly string[],
): readonly Record<string, unknown>[] {
  if (!Array.isArray(rows)) throw createError("invalid_result");
  return rows.map((row: unknown) => {
    if (!isRecord(row) || !hasExactKeys(row, keys)) {
      throw createError("invalid_result");
    }
    return row;
  });
}

function singleRow(
  createError: ErrorFactory,
  rows: unknown,
  keys: readonly string[],
): Record<string, unknown> {
  const read = readRows(createError, rows, keys);
  const [row] = read;
  if (read.length !== 1 || row === undefined) {
    throw createError("invalid_result");
  }
  return row;
}

/** The one `loaded` jsonb column a worker read answers with, or null for no row. */
function loadedDocument(
  createError: ErrorFactory,
  rows: unknown,
  keys: readonly string[],
): Record<string, unknown> | null {
  const read = readRows(createError, rows, loadedKeys);
  const [row] = read;
  if (read.length === 0 || row === undefined || row.loaded === null) {
    return null;
  }
  if (read.length !== 1) throw createError("invalid_result");
  const document = row.loaded;
  if (
    !isRecord(document) ||
    !hasExactKeys(document, keys) ||
    document.schemaVersion !== documentSchemaVersion
  ) {
    throw createError("invalid_result");
  }
  return document;
}

function readUuid(createError: ErrorFactory, value: unknown): string {
  if (!isValidSlackUuid(value)) throw createError("invalid_result");
  return value.toLowerCase();
}

function readNullableUuid(
  createError: ErrorFactory,
  value: unknown,
): string | null {
  return value === null ? null : readUuid(createError, value);
}

function readLabel(createError: ErrorFactory, value: unknown): string {
  if (!isValidSlackLabel(value)) throw createError("invalid_result");
  return value;
}

/** SQL returns an edge such as pending->connected, or null without an edge. */
function readNullableTransition(
  createError: ErrorFactory,
  value: unknown,
): string | null {
  if (value === null) return null;
  if (typeof value !== "string") throw createError("invalid_result");
  const edge =
    /^(pending|connected|degraded|disconnected|revoked)->(pending|connected|degraded|disconnected|revoked)$/u.exec(
      value,
    );
  if (edge === null || edge[0] !== value || edge[1] === edge[2])
    throw createError("invalid_result");
  return value;
}

function readCount(createError: ErrorFactory, value: unknown): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 0 ||
    value > maximumInteger
  ) {
    throw createError("invalid_result");
  }
  return value;
}

function readEmail(createError: ErrorFactory, value: unknown): string {
  if (
    typeof value !== "string" ||
    value.trim() === "" ||
    value.length > maximumEmailLength
  ) {
    throw createError("invalid_result");
  }
  return value;
}

function readPendingUserIds(
  createError: ErrorFactory,
  value: unknown,
): readonly string[] {
  if (
    !Array.isArray(value) ||
    value.length > maximumPendingMemberInvites ||
    !value.every(isValidSlackUserId)
  ) {
    throw createError("invalid_result");
  }
  return Object.freeze([...value]);
}

function readListed(
  createError: ErrorFactory,
  value: unknown,
): SlackChannelToCheck {
  if (!isRecord(value) || !hasExactKeys(value, listedKeys)) {
    throw createError("invalid_result");
  }
  if (
    !isValidSlackChannelId(value.channelExternalId) ||
    !isValidSlackTeamId(value.installationTeamId)
  ) {
    throw createError("invalid_result");
  }
  return Object.freeze({
    channelId: readUuid(createError, value.id),
    externalId: value.channelExternalId,
    installationTeamId: value.installationTeamId,
  });
}

/**
 * The worker's store over the Slack channel `private.*` functions. Every
 * input is checked against the rule the function enforces before the query
 * runs, and every answer is read field by field; a shape the adapter cannot
 * describe is refused rather than believed.
 */
export function createSlackChannelRepository(
  execute: SlackChannelQueryExecutor,
  createError: ErrorFactory = defaultErrorFactory,
): SlackChannelWorkerStore {
  return {
    async loadSlackChannelRequest(
      requestId: string,
    ): Promise<SlackChannelRequestIntent | null> {
      if (!isValidSlackUuid(requestId)) throw createError("invalid_input");
      const rows = await runQuery(
        createError,
        () => execute`
          select private.load_slack_channel_request(
            ${requestId}::pg_catalog.uuid
          ) as "loaded"
        `,
      );
      const document = loadedDocument(createError, rows, requestKeys);
      if (document === null) return null;
      if (
        typeof document.status !== "string" ||
        !isSlackChannelRequestStatus(document.status) ||
        typeof document.requestedName !== "string"
      ) {
        throw createError("invalid_result");
      }
      return Object.freeze({
        companyId: readUuid(createError, document.companyId),
        inviteEmail: readEmail(createError, document.inviteEmail),
        replacesChannelId: readNullableUuid(
          createError,
          document.replacesChannelId,
        ),
        requestId: readUuid(createError, document.id),
        requestedName: document.requestedName,
        status: document.status,
      });
    },

    async settleSlackChannelRequest(
      settlement,
    ): Promise<SlackChannelRequestSettlementResult> {
      if (!isValidSlackChannelRequestSettlement(settlement)) {
        throw createError("invalid_input");
      }
      const created = settlement.outcome === "created" ? settlement : null;
      const failed = settlement.outcome === "failed" ? settlement : null;
      const rows = await runQuery(
        createError,
        () => execute`
          select
            settled.outcome as "outcome",
            settled.slack_channel_id as "slackChannelId",
            settled.re_requested_delivery_count as "reRequestedDeliveryCount"
          from private.settle_slack_channel_request(
            ${settlement.requestId}::pg_catalog.uuid,
            ${settlement.outcome}::pg_catalog.text,
            ${created?.channelExternalId ?? null}::pg_catalog.text,
            ${created?.channelName ?? null}::pg_catalog.text,
            ${created?.inviteId ?? null}::pg_catalog.text,
            ${failed?.failureCode ?? null}::pg_catalog.text,
            ${settlement.correlationId}::pg_catalog.uuid
          ) as settled
        `,
      );
      const row = singleRow(createError, rows, settledKeys);
      if (
        typeof row.outcome !== "string" ||
        !settlementOutcomes.has(row.outcome)
      ) {
        // Any other answer is the function refusing the write; the worker
        // retries it and the request stays open.
        throw createError("query_failed");
      }
      return Object.freeze({
        outcome: row.outcome as SlackChannelRequestSettlementResult["outcome"],
        reRequestedDeliveryCount: readCount(
          createError,
          row.reRequestedDeliveryCount,
        ),
        slackChannelId: readNullableUuid(createError, row.slackChannelId),
      });
    },

    async loadSlackChannelForWorker(
      channelId: string,
    ): Promise<SlackChannelWorkerView | null> {
      if (!isValidSlackUuid(channelId)) throw createError("invalid_input");
      const rows = await runQuery(
        createError,
        () => execute`
          select private.load_slack_channel_for_worker(
            ${channelId}::pg_catalog.uuid
          ) as "loaded"
        `,
      );
      const document = loadedDocument(createError, rows, channelKeys);
      if (document === null) return null;
      if (
        !isValidSlackChannelId(document.channelExternalId) ||
        !isValidSlackTeamId(document.installationTeamId) ||
        typeof document.retired !== "boolean"
      ) {
        throw createError("invalid_result");
      }
      return Object.freeze({
        channelId: readUuid(createError, document.id),
        externalId: document.channelExternalId,
        installationTeamId: document.installationTeamId,
        invitedEmail:
          document.invitedEmail === null
            ? null
            : readEmail(createError, document.invitedEmail),
        pendingMemberUserIds: readPendingUserIds(
          createError,
          document.pendingMemberUserIds,
        ),
        retired: document.retired,
        status: readLabel(createError, document.status),
      });
    },

    async recordSlackInviteResent(record): Promise<void> {
      if (
        !isValidSlackUuid(record.channelId) ||
        !isValidSlackUuid(record.correlationId) ||
        record.inviteId.trim() === "" ||
        record.inviteId.length > 200
      ) {
        throw createError("invalid_input");
      }
      const rows = await runQuery(
        createError,
        () => execute`
          select recorded.outcome as "outcome"
          from private.record_slack_invite_resent(
            ${record.channelId}::pg_catalog.uuid,
            ${record.inviteId}::pg_catalog.text,
            ${record.correlationId}::pg_catalog.uuid
          ) as recorded
        `,
      );
      const row = singleRow(createError, rows, outcomeKeys);
      readLabel(createError, row.outcome);
    },

    async settleSlackChannelMemberInvite(settlement): Promise<void> {
      if (!isValidSlackChannelMemberInviteSettlement(settlement)) {
        throw createError("invalid_input");
      }
      const rows = await runQuery(
        createError,
        () => execute`
          select settled.outcome as "outcome"
          from private.settle_slack_channel_member_invite(
            ${settlement.channelId}::pg_catalog.uuid,
            ${[...settlement.externalUserIds]}::pg_catalog.text[],
            ${settlement.outcome}::pg_catalog.text,
            ${settlement.failureCode}::pg_catalog.text,
            ${settlement.correlationId}::pg_catalog.uuid
          ) as settled
        `,
      );
      const row = singleRow(createError, rows, outcomeKeys);
      readLabel(createError, row.outcome);
    },

    async listSlackChannelsToCheck(): Promise<readonly SlackChannelToCheck[]> {
      const rows = await runQuery(
        createError,
        () => execute`
          select private.list_slack_channels_to_check() as "loaded"
        `,
      );
      const listing = loadedDocument(createError, rows, listingKeys);
      if (listing === null || !Array.isArray(listing.channels)) {
        throw createError("invalid_result");
      }
      return Object.freeze(
        listing.channels.map((listed: unknown) =>
          readListed(createError, listed),
        ),
      );
    },

    async recordSlackConnectionProbe(
      probe,
    ): Promise<SlackConnectionProbeResult> {
      if (!isValidSlackConnectionProbe(probe)) {
        throw createError("invalid_input");
      }
      const rows = await runQuery(
        createError,
        () => execute`
          select
            recorded.outcome as "outcome",
            recorded.re_requested_delivery_count as "reRequestedDeliveryCount"
          from private.record_slack_connection_probe(
            ${probe.status}::pg_catalog.text,
            ${probe.errorCode}::pg_catalog.text,
            ${probe.teamId}::pg_catalog.text,
            ${probe.enterpriseId}::pg_catalog.text,
            ${probe.botUserId}::pg_catalog.text,
            ${probe.teamName}::pg_catalog.text,
            ${probe.appId}::pg_catalog.text
          ) as recorded
        `,
      );
      const row = singleRow(createError, rows, probedKeys);
      if (row.outcome !== "recorded") throw createError("invalid_result");
      return Object.freeze({
        reRequestedDeliveryCount: readCount(
          createError,
          row.reRequestedDeliveryCount,
        ),
      });
    },

    async recordSlackChannelObservation(
      observation,
    ): Promise<SlackChannelObservationResult> {
      if (!isValidSlackChannelObservation(observation)) {
        throw createError("invalid_input");
      }
      const rows = await runQuery(
        createError,
        () => execute`
          select
            observed.outcome as "outcome",
            observed.transitioned as "transitioned",
            observed.re_requested_delivery_count as "reRequestedDeliveryCount"
          from private.record_slack_channel_observation(
            ${observation.channelId}::pg_catalog.uuid,
            ${observation.observed}::pg_catalog.text,
            ${observation.healthReason}::pg_catalog.text,
            ${JSON.stringify(observation.remoteTeamIds)}::pg_catalog.jsonb,
            ${observation.correlationId}::pg_catalog.uuid
          ) as observed
        `,
      );
      const row = singleRow(createError, rows, observedKeys);
      return Object.freeze({
        outcome: readLabel(createError, row.outcome),
        reRequestedDeliveryCount: readCount(
          createError,
          row.reRequestedDeliveryCount,
        ),
        transitioned: readNullableTransition(createError, row.transitioned),
      });
    },
  };
}
