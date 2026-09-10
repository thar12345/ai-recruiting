import type {
  ConnectionSummary,
  SendingConnectionPort,
  SendingConnectionStatus,
  SendingWebhookState,
} from "@provena/application";

/**
 * Adapt `private.load_sending_connection_summary` to the application port. The
 * function is the authority on who may read it and on what the connection row
 * says; this adapter refuses to believe a row it cannot describe.
 */

export type SendingConnectionQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

type SendingConnectionErrorFactory = () => Error;

const uuidInputPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
// `private.record_provider_connection_probe` accepts exactly this shape for an
// error code, so a row carrying anything else was not written by a probe.
const errorCodePattern = /^[a-z][a-z0-9_]{0,63}$/u;
// PostgreSQL's integer ceiling: the counts are `integer` expressions.
const maximumInteger = 2_147_483_647;
const failureMessage = "Invalid sending connection result.";

const summaryKeys = Object.freeze([
  "globalUnmatchedReplyCount",
  "lastErrorCode",
  "lastHealthCheckAt",
  "mailboxesFailed",
  "mailboxesNotStarted",
  "mailboxesPaused",
  "mailboxesReady",
  "mailboxesWarming",
  "status",
  "webhookState",
] as const);

const webhookStates = Object.freeze([
  "disabled",
  "healthy",
  "lagging",
  "missing",
  "unknown",
] as const);

/**
 * Every status `app.connection_status` can hold, projected onto the four the
 * product draws. A revoked connection is one Provena cannot send through, so it
 * is reported as disconnected rather than given a fifth state nothing renders;
 * no probe can write `revoked`, so only an operator's revocation reaches this.
 */
const statusProjection: Readonly<Record<string, SendingConnectionStatus>> =
  Object.freeze({
    connected: "connected",
    degraded: "degraded",
    disconnected: "disconnected",
    pending: "pending",
    revoked: "disconnected",
  });

function fail(): never {
  throw new Error(failureMessage);
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(
  value: Readonly<Record<string, unknown>>,
  expected: readonly string[],
): boolean {
  const actual = Object.keys(value).sort();
  const sortedExpected = [...expected].sort();
  return (
    actual.length === sortedExpected.length &&
    actual.every((key, index) => key === sortedExpected[index])
  );
}

function normalizeUuidInput(value: unknown): string | null {
  return typeof value === "string" && uuidInputPattern.test(value)
    ? value.toLowerCase()
    : null;
}

function readCount(value: unknown): number {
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

function readNullableDate(value: unknown): Date | null {
  if (value === null) return null;
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) fail();
  return value;
}

function readNullableErrorCode(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== "string" || !errorCodePattern.test(value)) fail();
  return value;
}

function readStatus(value: unknown): SendingConnectionStatus {
  if (typeof value !== "string") fail();
  const status = statusProjection[value];
  if (status === undefined) fail();
  return status;
}

function readWebhookState(value: unknown): SendingWebhookState {
  if (typeof value !== "string" || !webhookStates.includes(value as never)) {
    fail();
  }
  return value as SendingWebhookState;
}

export function createSendingConnectionRepository(
  execute: SendingConnectionQueryExecutor,
  createError: SendingConnectionErrorFactory,
): SendingConnectionPort {
  return {
    loadSendingConnectionSummary: async (
      actor,
      provider,
    ): Promise<ConnectionSummary | null> => {
      try {
        const actorMemberId = normalizeUuidInput(actor.actorMemberId);
        const actorAuthUserId = normalizeUuidInput(actor.actorAuthUserId);
        if (actorMemberId === null || actorAuthUserId === null) fail();

        const rows = await execute`
          select
            loaded.status,
            loaded.webhook_state as "webhookState",
            loaded.global_unmatched_reply_count as "globalUnmatchedReplyCount",
            loaded.last_health_check_at as "lastHealthCheckAt",
            loaded.last_error_code as "lastErrorCode",
            loaded.mailboxes_not_started as "mailboxesNotStarted",
            loaded.mailboxes_warming as "mailboxesWarming",
            loaded.mailboxes_ready as "mailboxesReady",
            loaded.mailboxes_paused as "mailboxesPaused",
            loaded.mailboxes_failed as "mailboxesFailed"
          from private.load_sending_connection_summary(
            ${actorMemberId}::pg_catalog.uuid,
            ${actorAuthUserId}::pg_catalog.uuid,
            ${provider}::pg_catalog.text
          ) as loaded
        `;
        if (!Array.isArray(rows)) fail();
        // No row means the caller is not an active Member, or the provider is
        // not one the function answers for. Either way there is nothing to say.
        if (rows.length === 0) return null;
        if (rows.length !== 1) fail();
        const [row] = rows;
        if (!isRecord(row) || !hasExactKeys(row, summaryKeys)) fail();

        return Object.freeze({
          globalUnmatchedReplyCount: readCount(row.globalUnmatchedReplyCount),
          lastErrorCode: readNullableErrorCode(row.lastErrorCode),
          lastHealthCheckAt: readNullableDate(row.lastHealthCheckAt),
          mailboxes: Object.freeze({
            failed: readCount(row.mailboxesFailed),
            notStarted: readCount(row.mailboxesNotStarted),
            paused: readCount(row.mailboxesPaused),
            ready: readCount(row.mailboxesReady),
            warming: readCount(row.mailboxesWarming),
          }),
          provider,
          status: readStatus(row.status),
          webhookState: readWebhookState(row.webhookState),
        });
      } catch {
        throw createError();
      }
    },
  };
}
