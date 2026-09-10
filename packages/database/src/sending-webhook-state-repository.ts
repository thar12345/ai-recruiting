import type {
  SendingWebhookDeliveryHealthStore,
  SendingWebhookRecoveryStore,
  SendingWebhookSubscriptionRecord,
  SendingWebhookSubscriptionStore,
} from "@provena/application";

export type SendingWebhookStateQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

export class SendingWebhookStateRepositoryError extends Error {
  constructor() {
    super("Sending webhook state repository failure.");
    this.name = "SendingWebhookStateRepositoryError";
  }
}

type ErrorFactory = () => Error;
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exactKeys(
  value: Record<string, unknown>,
  expected: readonly string[],
) {
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  return (
    actual.length === wanted.length &&
    actual.every((key, index) => key === wanted[index])
  );
}

function validSubscription(
  value: unknown,
): value is SendingWebhookSubscriptionRecord {
  return (
    record(value) &&
    exactKeys(value, [
      "eventType",
      "lifecycle",
      "providerWebhookId",
      "schemaVersion",
      "targetUrl",
    ]) &&
    value.eventType === "all_events" &&
    (value.lifecycle === "active" ||
      value.lifecycle === "disabled" ||
      value.lifecycle === "unknown") &&
    typeof value.providerWebhookId === "string" &&
    value.providerWebhookId.length >= 1 &&
    value.providerWebhookId.length <= 200 &&
    value.schemaVersion === 1 &&
    typeof value.targetUrl === "string" &&
    value.targetUrl.startsWith("https://") &&
    value.targetUrl.length <= 2048
  );
}

function oneRow(
  rows: unknown,
  createError: ErrorFactory,
): Record<string, unknown> {
  if (!Array.isArray(rows) || rows.length !== 1 || !record(rows[0]))
    throw createError();
  return rows[0];
}

async function safely<T>(
  operation: () => Promise<T>,
  createError: ErrorFactory,
): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof SendingWebhookStateRepositoryError) throw error;
    throw createError();
  }
}

function outcome(
  rows: unknown,
  accepted: readonly string[],
  createError: ErrorFactory,
): string {
  const row = oneRow(rows, createError);
  if (
    !exactKeys(row, ["outcome"]) ||
    typeof row.outcome !== "string" ||
    !accepted.includes(row.outcome)
  ) {
    throw createError();
  }
  return row.outcome;
}

export function createSendingWebhookStateRepository(
  execute: SendingWebhookStateQueryExecutor,
  createError: ErrorFactory = () => new SendingWebhookStateRepositoryError(),
  now: () => Date = () => new Date(),
): SendingWebhookRecoveryStore & SendingWebhookDeliveryHealthStore {
  return Object.freeze({
    async listConnections(limit: number) {
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
        throw createError();
      }
      const rows = await safely(
        () => execute`
        select
          candidate.provider_connection_id::text as "providerConnectionId",
          candidate.public_id::text as "publicId",
          candidate.resume_transition_id::text as "resumeTransitionId"
        from private.list_sending_webhook_recovery_candidates(
          ${limit}::pg_catalog.int4
        ) as candidate
      `,
        createError,
      );
      if (!Array.isArray(rows) || rows.length > limit) throw createError();
      return Object.freeze(
        rows.map((value) => {
          if (
            !record(value) ||
            !exactKeys(value, [
              "providerConnectionId",
              "publicId",
              "resumeTransitionId",
            ])
          )
            throw createError();
          if (
            !uuidPattern.test(String(value.providerConnectionId)) ||
            !uuidPattern.test(String(value.publicId)) ||
            (value.resumeTransitionId !== null &&
              !uuidPattern.test(String(value.resumeTransitionId)))
          )
            throw createError();
          return Object.freeze({
            providerConnectionId: String(
              value.providerConnectionId,
            ).toLowerCase(),
            publicId: String(value.publicId).toLowerCase(),
            resumeTransitionId:
              value.resumeTransitionId === null
                ? null
                : String(value.resumeTransitionId).toLowerCase(),
          });
        }),
      );
    },

    async completeResume(
      request: Parameters<SendingWebhookRecoveryStore["completeResume"]>[0],
    ) {
      if (
        !uuidPattern.test(request.providerConnectionId) ||
        !uuidPattern.test(request.resumeTransitionId) ||
        !validSubscription(request.expected)
      )
        throw createError();
      const rows = await safely(
        () => execute`
        select completed.outcome
        from private.complete_sending_webhook_resume(
          ${request.providerConnectionId}::pg_catalog.uuid,
          ${request.resumeTransitionId}::pg_catalog.uuid,
          ${request.expected.providerWebhookId}::pg_catalog.text,
          ${request.expected.targetUrl}::pg_catalog.text,
          ${now()}::pg_catalog.timestamptz
        ) as completed
      `,
        createError,
      );
      return outcome(rows, ["completed", "conflict"], createError) as
        "completed" | "conflict";
    },

    async adopt(
      request: Parameters<SendingWebhookSubscriptionStore["adopt"]>[0],
    ) {
      if (
        !uuidPattern.test(request.providerConnectionId) ||
        !validSubscription(request.subscription)
      ) {
        throw createError();
      }
      const result = await safely(
        () => execute`
        select adopted.outcome
        from private.adopt_sending_webhook_subscription(
          ${request.providerConnectionId}::pg_catalog.uuid,
          ${request.subscription.providerWebhookId}::pg_catalog.text,
          ${request.subscription.targetUrl}::pg_catalog.text,
          ${request.subscription.lifecycle}::pg_catalog.text,
          ${now()}::pg_catalog.timestamptz
        ) as adopted
      `,
        createError,
      );
      const value = outcome(
        result,
        ["adopted", "conflict", "not_found"],
        createError,
      );
      return value === "adopted" ? "adopted" : "conflict";
    },

    async load(providerConnectionId: string) {
      if (!uuidPattern.test(providerConnectionId)) throw createError();
      const rows = await safely(
        () => execute`
        select private.load_sending_webhook_subscription(
          ${providerConnectionId}::pg_catalog.uuid
        ) as result
      `,
        createError,
      );
      const row = oneRow(rows, createError);
      if (
        !exactKeys(row, ["result"]) ||
        !record(row.result) ||
        typeof row.result.outcome !== "string"
      ) {
        throw createError();
      }
      if (
        row.result.outcome === "missing" ||
        row.result.outcome === "not_found"
      )
        return null;
      if (
        row.result.outcome !== "loaded" ||
        !validSubscription(row.result.subscription)
      )
        throw createError();
      return Object.freeze({ ...row.result.subscription });
    },

    async refreshLifecycle(
      request: Parameters<
        SendingWebhookSubscriptionStore["refreshLifecycle"]
      >[0],
    ) {
      if (
        !uuidPattern.test(request.providerConnectionId) ||
        !validSubscription(request.expected)
      ) {
        throw createError();
      }
      const rows = await safely(
        () => execute`
        select refreshed.outcome
        from private.refresh_sending_webhook_lifecycle(
          ${request.providerConnectionId}::pg_catalog.uuid,
          ${request.expected.providerWebhookId}::pg_catalog.text,
          ${request.expected.targetUrl}::pg_catalog.text,
          ${request.expected.lifecycle}::pg_catalog.text,
          ${request.lifecycle}::pg_catalog.text,
          ${now()}::pg_catalog.timestamptz
        ) as refreshed
      `,
        createError,
      );
      return outcome(rows, ["refreshed", "conflict"], createError) as
        "refreshed" | "conflict";
    },

    async mergeDeliveryLag(
      request: Parameters<
        SendingWebhookDeliveryHealthStore["mergeDeliveryLag"]
      >[0],
    ) {
      if (
        !uuidPattern.test(request.providerConnectionId) ||
        !validSubscription(request.expectedSubscription) ||
        typeof request.lagging !== "boolean" ||
        !Number.isInteger(request.deliveryCount) ||
        request.deliveryCount < 0 ||
        request.deliveryCount > 100_000 ||
        !(request.checkedAt instanceof Date) ||
        !Number.isFinite(request.checkedAt.valueOf()) ||
        (request.oldestUnresolvedFailureAt !== null &&
          (!(request.oldestUnresolvedFailureAt instanceof Date) ||
            !Number.isFinite(request.oldestUnresolvedFailureAt.valueOf()) ||
            request.oldestUnresolvedFailureAt.valueOf() >
              request.checkedAt.valueOf())) ||
        (request.deliveryCount === 0 &&
          request.oldestUnresolvedFailureAt !== null)
      ) {
        throw createError();
      }
      const rows = await safely(
        () => execute`
        select merged.outcome
        from private.merge_sending_webhook_delivery_lag(
          ${request.providerConnectionId}::pg_catalog.uuid,
          ${request.expectedSubscription.providerWebhookId}::pg_catalog.text,
          ${request.expectedSubscription.targetUrl}::pg_catalog.text,
          ${request.expectedSubscription.lifecycle}::pg_catalog.text,
          ${request.lagging}::pg_catalog.bool,
          ${request.deliveryCount}::pg_catalog.int4,
          ${request.oldestUnresolvedFailureAt}::pg_catalog.timestamptz,
          ${request.checkedAt}::pg_catalog.timestamptz
        ) as merged
      `,
        createError,
      );
      return outcome(rows, ["merged", "conflict"], createError) as
        "merged" | "conflict";
    },
  });
}

/** Re-expose optional Database members as one worker-only recovery port. */
export function sendingWebhookRecoveryStoreFor(
  store: Partial<SendingWebhookRecoveryStore>,
): SendingWebhookRecoveryStore {
  const methods = [
    "adopt",
    "completeResume",
    "listConnections",
    "load",
    "refreshLifecycle",
  ] as const;
  if (methods.some((method) => typeof store[method] !== "function")) {
    throw new SendingWebhookStateRepositoryError();
  }
  return Object.freeze({
    adopt: (request: Parameters<SendingWebhookRecoveryStore["adopt"]>[0]) =>
      store.adopt!(request),
    completeResume: (
      request: Parameters<SendingWebhookRecoveryStore["completeResume"]>[0],
    ) => store.completeResume!(request),
    listConnections: (
      limit: Parameters<SendingWebhookRecoveryStore["listConnections"]>[0],
    ) => store.listConnections!(limit),
    load: (
      providerConnectionId: Parameters<SendingWebhookRecoveryStore["load"]>[0],
    ) => store.load!(providerConnectionId),
    refreshLifecycle: (
      request: Parameters<SendingWebhookRecoveryStore["refreshLifecycle"]>[0],
    ) => store.refreshLifecycle!(request),
  });
}
