import {
  isValidSlackTeamId,
  isValidSlackUserId,
  isValidSlackUuid,
  type CompanySlackChannelLoadResult,
  type CompanySlackChannelRequestView,
  type CompanySlackChannelStatus,
  type CompanySlackChannelView,
  type RequestSlackChannelCheckResult,
  type RequestSlackChannelMemberResult,
  type RequestSlackChannelResult,
  type ResendSlackInvitationResult,
  type SlackChannelWebActor,
  type SlackChannelWebPort,
  type SlackConnectionChannelView,
  type SlackConnectionStatus,
  type SlackConnectionSummaryLoadResult,
  type SlackConnectionView,
} from "@provena/application";
import {
  isSlackChannelHealthReason,
  isSlackChannelRequestStatus,
  isSlackInviteState,
} from "@provena/domain";

/**
 * Adapt the web-role Slack channel functions to `SlackChannelWebPort`. Each
 * function checks the Member pair itself and answers a closed outcome; this
 * adapter validates the jsonb document it reads, `schemaVersion` first, and
 * refuses a shape it cannot describe rather than rendering a guess.
 */

export type SlackChannelWebQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

type ErrorFactory = () => Error;

const documentSchemaVersion = 1;
const maximumInteger = 2_147_483_647;
const maximumEmailLength = 320;
const maximumNameLength = 200;
const maximumSlugLength = 200;
// A requested name is `[a-z0-9-]`; a stored one is what Slack accepted, which
// may carry an underscore, so the read admits the settle function's shape.
const channelNamePattern = /^[a-z0-9][a-z0-9_-]{0,79}$/u;
const labelPattern = /^[a-z][a-z0-9_]{0,63}$/u;

const companyDocumentKeys = Object.freeze([
  "channel",
  "outcome",
  "request",
  "schemaVersion",
  "suggestedInviteEmail",
  "suggestedName",
]);
const channelKeys = Object.freeze([
  "channelName",
  "clientJoinedAt",
  "healthReason",
  "id",
  "installationTeamId",
  "inviteLastSentAt",
  "inviteSentAt",
  "inviteState",
  "inviteStateChangedAt",
  "invitedEmail",
  "lastCheckedAt",
  "pendingInviteUserCount",
  "permalinkChannelId",
  "remoteTeamCount",
  "remoteTeamIds",
  "status",
]);
const requestKeys = Object.freeze([
  "createdAt",
  "failureCode",
  "id",
  "requestedName",
  "status",
]);
const summaryDocumentKeys = Object.freeze([
  "channels",
  "connection",
  "outcome",
  "schemaVersion",
]);
const connectionKeys = Object.freeze([
  "lastCheckedAt",
  "lastErrorCode",
  "status",
  "teamName",
]);
const listedChannelKeys = Object.freeze([
  "channelName",
  "companyId",
  "companyName",
  "companySlug",
  "healthReason",
  "id",
  "inviteState",
  "status",
]);
const loadedKeys = Object.freeze(["loaded"]);
const requestChannelKeys = Object.freeze([
  "outboxEventId",
  "outcome",
  "requestId",
  "wasReplayed",
]);
const replayableKeys = Object.freeze([
  "outboxEventId",
  "outcome",
  "wasReplayed",
]);
const checkKeys = Object.freeze(["outboxEventId", "outcome"]);

/** A live channel is never `revoked`, and `degraded` is unused by the channel writers. */
const channelStatuses: ReadonlySet<string> = new Set<CompanySlackChannelStatus>(
  ["pending", "connected", "disconnected"],
);
const connectionStatuses: ReadonlySet<string> = new Set<SlackConnectionStatus>([
  "pending",
  "connected",
  "degraded",
  "disconnected",
  "revoked",
]);
const requestChannelRefusals: ReadonlySet<string> = new Set([
  "actor_forbidden",
  "invalid_request",
  "company_not_found",
  "idempotency_conflict",
  "company_archived",
  "channel_request_open",
  "name_claimed",
  "channel_live",
]);
const resendRefusals: ReadonlySet<string> = new Set([
  "actor_forbidden",
  "invalid_request",
  "not_found",
  "idempotency_conflict",
  "not_pending",
  "too_soon",
]);
const memberRefusals: ReadonlySet<string> = new Set([
  "actor_forbidden",
  "invalid_request",
  "not_found",
  "idempotency_conflict",
  "not_connected",
]);
const checkRefusals: ReadonlySet<string> = new Set([
  "actor_forbidden",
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

function singleRow(
  fail: () => never,
  rows: unknown,
  keys: readonly string[],
): Record<string, unknown> {
  if (!Array.isArray(rows) || rows.length !== 1) fail();
  const [row] = rows as unknown[];
  if (!isRecord(row) || !hasExactKeys(row, keys)) fail();
  return row;
}

/** The one `loaded` jsonb column a read answers with, checked for its version before anything else. */
function loadedDocument(
  fail: () => never,
  rows: unknown,
  keys: readonly string[],
): Record<string, unknown> {
  const row = singleRow(fail, rows, loadedKeys);
  const document = row.loaded;
  if (!isRecord(document) || document.schemaVersion !== documentSchemaVersion) {
    fail();
  }
  if (!hasExactKeys(document, keys)) fail();
  return document;
}

function readArray(fail: () => never, value: unknown): readonly unknown[] {
  if (!Array.isArray(value)) fail();
  return value as readonly unknown[];
}

function readUuid(fail: () => never, value: unknown): string {
  if (!isValidSlackUuid(value)) fail();
  return value.toLowerCase();
}

function readBoolean(fail: () => never, value: unknown): boolean {
  if (typeof value !== "boolean") fail();
  return value;
}

function readIsoDate(fail: () => never, value: unknown): Date {
  if (typeof value !== "string") fail();
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) fail();
  return parsed;
}

function readNullableIsoDate(fail: () => never, value: unknown): Date | null {
  return value === null ? null : readIsoDate(fail, value);
}

function readCount(fail: () => never, value: unknown): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 0 ||
    value > maximumInteger
  ) {
    fail();
  }
  return value;
}

function readBoundedText(
  fail: () => never,
  value: unknown,
  maximumLength: number,
): string {
  if (
    typeof value !== "string" ||
    value.trim() === "" ||
    value.length > maximumLength
  ) {
    fail();
  }
  return value;
}

function readNullableEmail(fail: () => never, value: unknown): string | null {
  return value === null
    ? null
    : readBoundedText(fail, value, maximumEmailLength);
}

function readChannelName(fail: () => never, value: unknown): string {
  if (typeof value !== "string" || !channelNamePattern.test(value)) fail();
  return value;
}

function readNullableLabel(fail: () => never, value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== "string" || !labelPattern.test(value)) fail();
  return value;
}

function readChannelStatus(
  fail: () => never,
  value: unknown,
): CompanySlackChannelStatus {
  if (typeof value !== "string" || !channelStatuses.has(value)) fail();
  return value as CompanySlackChannelStatus;
}

function readHealthReason(fail: () => never, value: unknown) {
  if (value === null) return null;
  if (typeof value !== "string" || !isSlackChannelHealthReason(value)) fail();
  return value;
}

function readInviteState(fail: () => never, value: unknown) {
  if (value === null) return null;
  if (typeof value !== "string" || !isSlackInviteState(value)) fail();
  return value;
}

function readTeamIds(fail: () => never, value: unknown): readonly string[] {
  if (!Array.isArray(value) || !value.every(isValidSlackTeamId)) fail();
  return Object.freeze([...value]);
}

function readNullableTeamId(fail: () => never, value: unknown): string | null {
  if (value === null) return null;
  if (!isValidSlackTeamId(value)) fail();
  return value;
}

function readNullableChannelExternalId(
  fail: () => never,
  value: unknown,
): string | null {
  if (value === null) return null;
  if (typeof value !== "string" || !/^[CG][A-Z0-9]{1,31}$/u.test(value)) {
    fail();
  }
  return value;
}

function readChannel(
  fail: () => never,
  value: unknown,
): CompanySlackChannelView | null {
  if (value === null) return null;
  if (!isRecord(value) || !hasExactKeys(value, channelKeys)) fail();
  const status = readChannelStatus(fail, value.status);
  const healthReason = readHealthReason(fail, value.healthReason);
  // The column check: unhealthy carries a reason and nothing else does.
  if ((status === "disconnected") !== (healthReason !== null)) fail();
  return Object.freeze({
    id: readUuid(fail, value.id),
    channelName: readChannelName(fail, value.channelName),
    status,
    inviteState: readInviteState(fail, value.inviteState),
    invitedEmail: readNullableEmail(fail, value.invitedEmail),
    inviteSentAt: readNullableIsoDate(fail, value.inviteSentAt),
    inviteLastSentAt: readNullableIsoDate(fail, value.inviteLastSentAt),
    inviteStateChangedAt: readNullableIsoDate(fail, value.inviteStateChangedAt),
    healthReason,
    lastCheckedAt: readNullableIsoDate(fail, value.lastCheckedAt),
    remoteTeamCount: readCount(fail, value.remoteTeamCount),
    clientJoinedAt: readNullableIsoDate(fail, value.clientJoinedAt),
    pendingInviteUserCount: readCount(fail, value.pendingInviteUserCount),
    permalinkChannelId: readNullableChannelExternalId(
      fail,
      value.permalinkChannelId,
    ),
    installationTeamId: readNullableTeamId(fail, value.installationTeamId),
    remoteTeamIds: readTeamIds(fail, value.remoteTeamIds),
  });
}

function readRequest(
  fail: () => never,
  value: unknown,
): CompanySlackChannelRequestView | null {
  if (value === null) return null;
  if (!isRecord(value) || !hasExactKeys(value, requestKeys)) fail();
  if (
    typeof value.status !== "string" ||
    !isSlackChannelRequestStatus(value.status)
  ) {
    fail();
  }
  const failureCode = readNullableLabel(fail, value.failureCode);
  if ((value.status === "failed") !== (failureCode !== null)) fail();
  return Object.freeze({
    id: readUuid(fail, value.id),
    status: value.status,
    failureCode,
    requestedName: readChannelName(fail, value.requestedName),
    createdAt: readIsoDate(fail, value.createdAt),
  });
}

function readConnection(
  fail: () => never,
  value: unknown,
): SlackConnectionView | null {
  if (value === null) return null;
  if (!isRecord(value) || !hasExactKeys(value, connectionKeys)) fail();
  if (
    typeof value.status !== "string" ||
    !connectionStatuses.has(value.status)
  ) {
    fail();
  }
  return Object.freeze({
    status: value.status as SlackConnectionStatus,
    lastCheckedAt: readNullableIsoDate(fail, value.lastCheckedAt),
    lastErrorCode: readNullableLabel(fail, value.lastErrorCode),
    teamName:
      value.teamName === null
        ? null
        : readBoundedText(fail, value.teamName, maximumNameLength),
  });
}

function readListedChannel(
  fail: () => never,
  value: unknown,
): SlackConnectionChannelView {
  if (!isRecord(value) || !hasExactKeys(value, listedChannelKeys)) fail();
  const status = readChannelStatus(fail, value.status);
  const healthReason = readHealthReason(fail, value.healthReason);
  if ((status === "disconnected") !== (healthReason !== null)) fail();
  return Object.freeze({
    id: readUuid(fail, value.id),
    companyId: readUuid(fail, value.companyId),
    companyName: readBoundedText(fail, value.companyName, maximumNameLength),
    companySlug: readBoundedText(fail, value.companySlug, maximumSlugLength),
    channelName: readChannelName(fail, value.channelName),
    status,
    healthReason,
    inviteState: readInviteState(fail, value.inviteState),
  });
}

function validActor(actor: SlackChannelWebActor): boolean {
  return (
    isValidSlackUuid(actor.actorMemberId) &&
    isValidSlackUuid(actor.actorAuthUserId)
  );
}

export function createSlackChannelWebRepository(
  execute: SlackChannelWebQueryExecutor,
  createError: ErrorFactory,
): SlackChannelWebPort {
  const fail = (): never => {
    throw createError();
  };

  async function query(run: () => Promise<unknown>): Promise<unknown> {
    try {
      return await run();
    } catch {
      return fail();
    }
  }

  return Object.freeze({
    async loadCompanySlackChannel(
      actor,
      companyId,
    ): Promise<CompanySlackChannelLoadResult> {
      if (!validActor(actor) || !isValidSlackUuid(companyId)) fail();
      const rows = await query(
        () => execute`
          select private.load_company_slack_channel(
            ${actor.actorMemberId}::pg_catalog.uuid,
            ${actor.actorAuthUserId}::pg_catalog.uuid,
            ${companyId}::pg_catalog.uuid
          ) as "loaded"
        `,
      );
      const document = loadedDocument(fail, rows, companyDocumentKeys);
      if (
        document.outcome === "actor_forbidden" ||
        document.outcome === "not_found"
      ) {
        return Object.freeze({ outcome: document.outcome });
      }
      if (document.outcome !== "loaded") fail();
      return Object.freeze({
        outcome: "loaded",
        snapshot: Object.freeze({
          channel: readChannel(fail, document.channel),
          request: readRequest(fail, document.request),
          suggestedName:
            document.suggestedName === null
              ? null
              : readChannelName(fail, document.suggestedName),
          suggestedInviteEmail: readNullableEmail(
            fail,
            document.suggestedInviteEmail,
          ),
        }),
      });
    },

    async loadSlackConnectionSummary(
      actor,
    ): Promise<SlackConnectionSummaryLoadResult> {
      if (!validActor(actor)) fail();
      const rows = await query(
        () => execute`
          select private.load_slack_connection_summary(
            ${actor.actorMemberId}::pg_catalog.uuid,
            ${actor.actorAuthUserId}::pg_catalog.uuid
          ) as "loaded"
        `,
      );
      const document = loadedDocument(fail, rows, summaryDocumentKeys);
      if (document.outcome === "actor_forbidden") {
        return Object.freeze({ outcome: "actor_forbidden" });
      }
      const channels = readArray(fail, document.channels);
      if (document.outcome !== "loaded") fail();
      return Object.freeze({
        outcome: "loaded",
        summary: Object.freeze({
          connection: readConnection(fail, document.connection),
          channels: Object.freeze(
            channels.map((channel) => readListedChannel(fail, channel)),
          ),
        }),
      });
    },

    async requestSlackChannel(command): Promise<RequestSlackChannelResult> {
      if (
        !validActor(command) ||
        !isValidSlackUuid(command.companyId) ||
        !isValidSlackUuid(command.idempotencyKey) ||
        !isValidSlackUuid(command.correlationId) ||
        (command.replacesChannelId !== null &&
          !isValidSlackUuid(command.replacesChannelId)) ||
        command.channelName.length > 80 ||
        command.inviteEmail.length > maximumEmailLength
      ) {
        fail();
      }
      const rows = await query(
        () => execute`
          select
            requested.outcome as "outcome",
            requested.request_id as "requestId",
            requested.outbox_event_id as "outboxEventId",
            requested.was_replayed as "wasReplayed"
          from private.request_slack_channel(
            ${command.actorMemberId}::pg_catalog.uuid,
            ${command.actorAuthUserId}::pg_catalog.uuid,
            ${command.companyId}::pg_catalog.uuid,
            ${command.channelName}::pg_catalog.text,
            ${command.inviteEmail}::pg_catalog.text,
            ${command.replacesChannelId}::pg_catalog.uuid,
            ${command.idempotencyKey}::pg_catalog.uuid,
            ${command.correlationId}::pg_catalog.uuid
          ) as requested
        `,
      );
      const row = singleRow(fail, rows, requestChannelKeys);
      if (row.outcome === "requested") {
        return Object.freeze({
          outcome: "requested",
          requestId: readUuid(fail, row.requestId),
          outboxEventId: readUuid(fail, row.outboxEventId),
          wasReplayed: readBoolean(fail, row.wasReplayed),
        });
      }
      if (
        typeof row.outcome !== "string" ||
        !requestChannelRefusals.has(row.outcome)
      ) {
        fail();
      }
      return Object.freeze({
        outcome: row.outcome as Exclude<
          RequestSlackChannelResult["outcome"],
          "requested"
        >,
      });
    },

    async resendSlackInvitation(command): Promise<ResendSlackInvitationResult> {
      if (
        !validActor(command) ||
        !isValidSlackUuid(command.channelId) ||
        !isValidSlackUuid(command.idempotencyKey) ||
        !isValidSlackUuid(command.correlationId) ||
        (command.inviteEmail !== null &&
          command.inviteEmail.length > maximumEmailLength)
      ) {
        fail();
      }
      const rows = await query(
        () => execute`
          select
            resent.outcome as "outcome",
            resent.outbox_event_id as "outboxEventId",
            resent.was_replayed as "wasReplayed"
          from private.resend_slack_invitation(
            ${command.actorMemberId}::pg_catalog.uuid,
            ${command.actorAuthUserId}::pg_catalog.uuid,
            ${command.channelId}::pg_catalog.uuid,
            ${command.idempotencyKey}::pg_catalog.uuid,
            ${command.correlationId}::pg_catalog.uuid,
            ${command.inviteEmail}::pg_catalog.text
          ) as resent
        `,
      );
      const row = singleRow(fail, rows, replayableKeys);
      if (row.outcome === "requested") {
        return Object.freeze({
          outcome: "requested",
          outboxEventId: readUuid(fail, row.outboxEventId),
          wasReplayed: readBoolean(fail, row.wasReplayed),
        });
      }
      if (typeof row.outcome !== "string" || !resendRefusals.has(row.outcome)) {
        fail();
      }
      return Object.freeze({
        outcome: row.outcome as Exclude<
          ResendSlackInvitationResult["outcome"],
          "requested"
        >,
      });
    },

    async requestSlackChannelMember(
      command,
    ): Promise<RequestSlackChannelMemberResult> {
      if (
        !validActor(command) ||
        !isValidSlackUuid(command.channelId) ||
        !isValidSlackUserId(command.externalUserId) ||
        !isValidSlackUuid(command.idempotencyKey) ||
        !isValidSlackUuid(command.correlationId)
      ) {
        fail();
      }
      const rows = await query(
        () => execute`
          select
            requested.outcome as "outcome",
            requested.outbox_event_id as "outboxEventId",
            requested.was_replayed as "wasReplayed"
          from private.request_slack_channel_member(
            ${command.actorMemberId}::pg_catalog.uuid,
            ${command.actorAuthUserId}::pg_catalog.uuid,
            ${command.channelId}::pg_catalog.uuid,
            ${command.externalUserId}::pg_catalog.text,
            ${command.idempotencyKey}::pg_catalog.uuid,
            ${command.correlationId}::pg_catalog.uuid
          ) as requested
        `,
      );
      const row = singleRow(fail, rows, replayableKeys);
      if (row.outcome === "requested") {
        return Object.freeze({
          outcome: "requested",
          outboxEventId: readUuid(fail, row.outboxEventId),
          wasReplayed: readBoolean(fail, row.wasReplayed),
        });
      }
      if (typeof row.outcome !== "string" || !memberRefusals.has(row.outcome)) {
        fail();
      }
      return Object.freeze({
        outcome: row.outcome as Exclude<
          RequestSlackChannelMemberResult["outcome"],
          "requested"
        >,
      });
    },

    async requestSlackChannelCheck(
      command,
    ): Promise<RequestSlackChannelCheckResult> {
      if (
        !validActor(command) ||
        !isValidSlackUuid(command.channelId) ||
        !isValidSlackUuid(command.correlationId)
      ) {
        fail();
      }
      const rows = await query(
        () => execute`
          select
            requested.outcome as "outcome",
            requested.outbox_event_id as "outboxEventId"
          from private.request_slack_channel_check(
            ${command.actorMemberId}::pg_catalog.uuid,
            ${command.actorAuthUserId}::pg_catalog.uuid,
            ${command.channelId}::pg_catalog.uuid,
            ${command.correlationId}::pg_catalog.uuid
          ) as requested
        `,
      );
      const row = singleRow(fail, rows, checkKeys);
      if (row.outcome === "requested") {
        return Object.freeze({
          outcome: "requested",
          outboxEventId: readUuid(fail, row.outboxEventId),
        });
      }
      if (typeof row.outcome !== "string" || !checkRefusals.has(row.outcome)) {
        fail();
      }
      return Object.freeze({
        outcome: row.outcome as "actor_forbidden" | "not_found",
      });
    },
  } satisfies SlackChannelWebPort);
}
