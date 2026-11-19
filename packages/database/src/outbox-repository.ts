import type {
  OperatorAlertPort,
  OutboxDispatchPort,
  OutboxFinalizationOutcome,
} from "@provena/application";

export type OutboxQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

/**
 * `invalid_input` is refused before any query runs, `invalid_result` means the
 * database answered with a shape the adapter will not trust, and
 * `query_failed` is the query itself failing. A caller that retries an outage
 * must not retry a rejected input, so the three are kept apart.
 */
export type OutboxRepositoryErrorCode =
  "invalid_input" | "invalid_result" | "query_failed";

export class OutboxRepositoryError extends Error {
  readonly code: OutboxRepositoryErrorCode;

  constructor(code: OutboxRepositoryErrorCode) {
    super(`Outbox repository failure: ${code}.`);
    this.name = "OutboxRepositoryError";
    this.code = code;
  }
}

type ErrorFactory = (code: OutboxRepositoryErrorCode) => Error;

const defaultErrorFactory: ErrorFactory = (code) =>
  new OutboxRepositoryError(code);

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const workerIdPattern = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/u;
const errorCodePattern = /^[a-z0-9][a-z0-9_]{0,63}$/u;
/** Mirrors the registry-name rule `private.claim_outbox_events` enforces. */
const registeredEventNamePattern =
  /^provena\/[a-z0-9-]+(\.[a-z0-9-]+)*\.v[0-9]+$/u;
const maximumDedupeKeyLength = 200;
const operatorAlertSubjectTypes = new Set([
  "outbox_event",
  "provider_connection",
  "provider_effect",
  "sending_domain",
  "sending_inbox",
  "webhook_inbox",
]);
const operatorAlertTypes = new Set([
  "manual_triage",
  "pending_client_chase",
  "post_approval_intro",
  "provider_failure",
  "sending_attention",
]);
const claimedKeys = [
  "attemptCount",
  "claimToken",
  "eventType",
  "firstEligibleAt",
  "id",
  "leaseExpiresAt",
  "payload",
  "payloadSchemaVersion",
] as const;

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

function normalizeUuid(value: unknown): string | null {
  return typeof value === "string" && uuidPattern.test(value)
    ? value.toLowerCase()
    : null;
}

function validDate(value: unknown): value is Date {
  return value instanceof Date && !Number.isNaN(value.getTime());
}

function validEventTypes(value: readonly string[]): boolean {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    new Set(value).size === value.length &&
    value.every(
      (name) =>
        typeof name === "string" && registeredEventNamePattern.test(name),
    )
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

function mapFinalization(
  createError: ErrorFactory,
  rows: unknown,
): OutboxFinalizationOutcome {
  if (
    !Array.isArray(rows) ||
    rows.length !== 1 ||
    !isRecord(rows[0]) ||
    !hasExactKeys(rows[0], ["outcome"]) ||
    (rows[0].outcome !== "claim_lost" && rows[0].outcome !== "finalized")
  ) {
    throw createError("invalid_result");
  }
  return rows[0].outcome;
}

export function createOutboxRepository(
  execute: OutboxQueryExecutor,
  createError: ErrorFactory = defaultErrorFactory,
): OutboxDispatchPort {
  return Object.freeze({
    async claim(input: Parameters<OutboxDispatchPort["claim"]>[0]) {
      const claimToken = normalizeUuid(input.claimToken);
      if (
        !Number.isInteger(input.batchSize) ||
        input.batchSize < 1 ||
        input.batchSize > 50 ||
        input.leaseSeconds !== 300 ||
        claimToken === null ||
        !workerIdPattern.test(input.workerId) ||
        !validDate(input.now) ||
        !validEventTypes(input.eventTypes)
      ) {
        throw createError("invalid_input");
      }
      const eventTypes = [...input.eventTypes];
      const rows = await runQuery(
        createError,
        () => execute`
          select
            claimed.id::text as "id",
            claimed.event_type as "eventType",
            claimed.payload_json as "payload",
            claimed.payload_schema_version as "payloadSchemaVersion",
            claimed.attempt_count as "attemptCount",
            claimed.first_eligible_at as "firstEligibleAt",
            claimed.returned_claim_token::text as "claimToken",
            claimed.lease_expires_at as "leaseExpiresAt"
          from private.claim_outbox_events(
            ${input.batchSize}::pg_catalog.int4,
            ${input.leaseSeconds}::pg_catalog.int4,
            ${input.workerId}::pg_catalog.text,
            ${claimToken}::pg_catalog.uuid,
            ${eventTypes}::pg_catalog.text[]
          ) as claimed
        `,
      );
      if (!Array.isArray(rows) || rows.length > input.batchSize) {
        throw createError("invalid_result");
      }
      const ids = new Set<string>();
      return Object.freeze(
        rows.map((row) => {
          if (!isRecord(row) || !hasExactKeys(row, claimedKeys)) {
            throw createError("invalid_result");
          }
          const id = normalizeUuid(row.id);
          const returnedToken = normalizeUuid(row.claimToken);
          if (
            id === null ||
            ids.has(id) ||
            returnedToken !== claimToken ||
            typeof row.eventType !== "string" ||
            !eventTypes.includes(row.eventType) ||
            row.payload === undefined ||
            !Number.isInteger(row.payloadSchemaVersion) ||
            (row.payloadSchemaVersion as number) < 1 ||
            !Number.isInteger(row.attemptCount) ||
            (row.attemptCount as number) < 0 ||
            !validDate(row.firstEligibleAt) ||
            !validDate(row.leaseExpiresAt) ||
            row.leaseExpiresAt.getTime() <= input.now.getTime()
          ) {
            throw createError("invalid_result");
          }
          ids.add(id);
          return Object.freeze({
            attemptCount: row.attemptCount as number,
            claimToken: returnedToken,
            eventType: row.eventType,
            firstEligibleAt: new Date(row.firstEligibleAt.getTime()),
            id,
            leaseExpiresAt: new Date(row.leaseExpiresAt.getTime()),
            payload: row.payload,
            payloadSchemaVersion: row.payloadSchemaVersion as number,
          });
        }),
      );
    },
    async markPublished(
      input: Parameters<OutboxDispatchPort["markPublished"]>[0],
    ) {
      const id = normalizeUuid(input.id);
      const claimToken = normalizeUuid(input.claimToken);
      const externalEventId = normalizeUuid(input.externalEventId);
      if (
        id === null ||
        claimToken === null ||
        externalEventId !== id ||
        !validDate(input.now)
      ) {
        throw createError("invalid_input");
      }
      const rows = await runQuery(
        createError,
        () => execute`
          select published.outcome
          from private.mark_outbox_published(
            ${id}::pg_catalog.uuid,
            ${claimToken}::pg_catalog.uuid,
            ${externalEventId}::pg_catalog.uuid,
            ${input.now}::pg_catalog.timestamptz
          ) as published
        `,
      );
      return mapFinalization(createError, rows);
    },
    async recordFailure(
      input: Parameters<OutboxDispatchPort["recordFailure"]>[0],
    ) {
      const id = normalizeUuid(input.id);
      const claimToken = normalizeUuid(input.claimToken);
      const availableAt =
        input.plan.decision === "retry" ? input.plan.availableAt : null;
      const reason =
        input.plan.decision === "dead_letter" ? input.plan.reason : null;
      if (
        id === null ||
        claimToken === null ||
        !errorCodePattern.test(input.errorCode) ||
        !validDate(input.now) ||
        !Number.isInteger(input.plan.attemptCount) ||
        input.plan.attemptCount < 1 ||
        input.plan.attemptCount > 8 ||
        (availableAt !== null && !validDate(availableAt))
      ) {
        throw createError("invalid_input");
      }
      const rows = await runQuery(
        createError,
        () => execute`
          select failed.outcome
          from private.fail_outbox_event(
            ${id}::pg_catalog.uuid,
            ${claimToken}::pg_catalog.uuid,
            ${input.errorCode}::pg_catalog.text,
            ${input.now}::pg_catalog.timestamptz,
            ${input.plan.attemptCount}::pg_catalog.int4,
            ${input.plan.decision}::pg_catalog.text,
            ${availableAt}::pg_catalog.timestamptz,
            ${reason}::pg_catalog.text
          ) as failed
        `,
      );
      return mapFinalization(createError, rows);
    },
  });
}

/**
 * Every operator task the worker raises goes through
 * `private.raise_operator_task`, which keeps one open task per dedupe key. The
 * function needs a subject row, so the port's fleet-wide null subject is
 * refused here rather than turned into a task with no identity.
 */
export function createOperatorAlertRepository(
  execute: OutboxQueryExecutor,
  createError: ErrorFactory = defaultErrorFactory,
): OperatorAlertPort {
  return Object.freeze({
    async raise(alert: Parameters<OperatorAlertPort["raise"]>[0]) {
      const subjectId = normalizeUuid(alert.subjectId);
      if (
        subjectId === null ||
        !operatorAlertSubjectTypes.has(alert.subjectType) ||
        !operatorAlertTypes.has(alert.type) ||
        typeof alert.dedupeKey !== "string" ||
        alert.dedupeKey.trim() === "" ||
        alert.dedupeKey.length > maximumDedupeKeyLength ||
        !errorCodePattern.test(alert.reasonCode)
      ) {
        throw createError("invalid_input");
      }
      const rows = await runQuery(
        createError,
        () => execute`
          select private.raise_operator_task(
            ${alert.type}::pg_catalog.text,
            ${alert.dedupeKey}::pg_catalog.text,
            ${alert.subjectType}::pg_catalog.text,
            ${subjectId}::pg_catalog.uuid,
            ${alert.reasonCode}::pg_catalog.text
          )::text as "taskId"
        `,
      );
      if (
        !Array.isArray(rows) ||
        rows.length !== 1 ||
        !isRecord(rows[0]) ||
        !hasExactKeys(rows[0], ["taskId"]) ||
        normalizeUuid(rows[0].taskId) === null
      ) {
        throw createError("invalid_result");
      }
    },
  });
}
