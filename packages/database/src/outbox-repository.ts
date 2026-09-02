import type {
  OperatorAlertPort,
  OutboxDispatchPort,
  OutboxFinalizationOutcome,
} from "@provena/application";

export type OutboxQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

type ErrorFactory = () => Error;

export const a2DispatchableOutboxEventTypes = Object.freeze([
  "provena/role-brain.diff.requested.v1",
  "provena/role-brain.generate.requested.v1",
] as const);

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const workerIdPattern = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/u;
const errorCodePattern = /^[a-z0-9][a-z0-9_]{0,63}$/u;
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

function mapFinalization(rows: unknown): OutboxFinalizationOutcome {
  if (
    !Array.isArray(rows) ||
    rows.length !== 1 ||
    !isRecord(rows[0]) ||
    !hasExactKeys(rows[0], ["outcome"]) ||
    (rows[0].outcome !== "claim_lost" && rows[0].outcome !== "finalized")
  ) {
    throw new Error("Invalid outbox command result.");
  }
  return rows[0].outcome;
}

export function createOutboxRepository(
  execute: OutboxQueryExecutor,
  createError: ErrorFactory = () => new Error("Outbox database unavailable."),
): OutboxDispatchPort {
  return Object.freeze({
    async claim(input: Parameters<OutboxDispatchPort["claim"]>[0]) {
      try {
        const claimToken = normalizeUuid(input.claimToken);
        if (
          !Number.isInteger(input.batchSize) ||
          input.batchSize < 1 ||
          input.batchSize > 50 ||
          input.leaseSeconds !== 300 ||
          claimToken === null ||
          !workerIdPattern.test(input.workerId) ||
          !validDate(input.now)
        ) {
          throw new Error("Invalid outbox claim input.");
        }
        const rows = await execute`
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
            ${input.batchSize}::pg_catalog.integer,
            ${input.leaseSeconds}::pg_catalog.integer,
            ${input.workerId}::pg_catalog.text,
            ${claimToken}::pg_catalog.uuid,
            ${[...a2DispatchableOutboxEventTypes]}::pg_catalog.text[]
          ) as claimed
        `;
        if (!Array.isArray(rows) || rows.length > input.batchSize) {
          throw new Error("Invalid outbox claim result.");
        }
        const ids = new Set<string>();
        return Object.freeze(
          rows.map((row) => {
            if (!isRecord(row) || !hasExactKeys(row, claimedKeys)) {
              throw new Error("Invalid outbox claim result.");
            }
            const id = normalizeUuid(row.id);
            const returnedToken = normalizeUuid(row.claimToken);
            if (
              id === null ||
              ids.has(id) ||
              returnedToken !== claimToken ||
              !a2DispatchableOutboxEventTypes.includes(
                row.eventType as (typeof a2DispatchableOutboxEventTypes)[number],
              ) ||
              row.payload === undefined ||
              !Number.isInteger(row.payloadSchemaVersion) ||
              (row.payloadSchemaVersion as number) < 1 ||
              !Number.isInteger(row.attemptCount) ||
              (row.attemptCount as number) < 0 ||
              !validDate(row.firstEligibleAt) ||
              !validDate(row.leaseExpiresAt) ||
              row.leaseExpiresAt.getTime() <= input.now.getTime()
            ) {
              throw new Error("Invalid outbox claim result.");
            }
            ids.add(id);
            return Object.freeze({
              attemptCount: row.attemptCount as number,
              claimToken: returnedToken,
              eventType:
                row.eventType as (typeof a2DispatchableOutboxEventTypes)[number],
              firstEligibleAt: new Date(row.firstEligibleAt.getTime()),
              id,
              leaseExpiresAt: new Date(row.leaseExpiresAt.getTime()),
              payload: row.payload,
              payloadSchemaVersion: row.payloadSchemaVersion as number,
            });
          }),
        );
      } catch {
        throw createError();
      }
    },
    async markPublished(
      input: Parameters<OutboxDispatchPort["markPublished"]>[0],
    ) {
      try {
        const id = normalizeUuid(input.id);
        const claimToken = normalizeUuid(input.claimToken);
        const externalEventId = normalizeUuid(input.externalEventId);
        if (
          id === null ||
          claimToken === null ||
          externalEventId !== id ||
          !validDate(input.now)
        ) {
          throw new Error("Invalid outbox publication input.");
        }
        const rows = await execute`
          select published.outcome
          from private.mark_outbox_published(
            ${id}::pg_catalog.uuid,
            ${claimToken}::pg_catalog.uuid,
            ${externalEventId}::pg_catalog.uuid,
            ${input.now}::pg_catalog.timestamptz
          ) as published
        `;
        return mapFinalization(rows);
      } catch {
        throw createError();
      }
    },
    async recordFailure(
      input: Parameters<OutboxDispatchPort["recordFailure"]>[0],
    ) {
      try {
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
          throw new Error("Invalid outbox failure input.");
        }
        const rows = await execute`
          select failed.outcome
          from private.fail_outbox_event(
            ${id}::pg_catalog.uuid,
            ${claimToken}::pg_catalog.uuid,
            ${input.errorCode}::pg_catalog.text,
            ${input.now}::pg_catalog.timestamptz,
            ${input.plan.attemptCount}::pg_catalog.integer,
            ${input.plan.decision}::pg_catalog.text,
            ${availableAt}::pg_catalog.timestamptz,
            ${reason}::pg_catalog.text
          ) as failed
        `;
        return mapFinalization(rows);
      } catch {
        throw createError();
      }
    },
  });
}

export function createOperatorAlertRepository(
  execute: OutboxQueryExecutor,
  createError: ErrorFactory = () => new Error("Alert database unavailable."),
): OperatorAlertPort {
  return Object.freeze({
    async raise(alert: Parameters<OperatorAlertPort["raise"]>[0]) {
      try {
        const subjectId = normalizeUuid(alert.subjectId);
        if (
          subjectId === null ||
          alert.subjectType !== "outbox_event" ||
          alert.type !== "provider_failure" ||
          alert.dedupeKey !== `outbox_event:${subjectId}` ||
          !errorCodePattern.test(alert.reasonCode)
        ) {
          throw new Error("Invalid operator alert input.");
        }
        const rows = await execute`
          select recorded.outcome
          from private.raise_operator_alert(
            ${alert.dedupeKey}::pg_catalog.text,
            ${alert.reasonCode}::pg_catalog.text,
            ${subjectId}::pg_catalog.uuid,
            ${alert.subjectType}::pg_catalog.text,
            ${alert.type}::pg_catalog.text
          ) as recorded
        `;
        if (
          !Array.isArray(rows) ||
          rows.length !== 1 ||
          !isRecord(rows[0]) ||
          !hasExactKeys(rows[0], ["outcome"]) ||
          rows[0].outcome !== "recorded"
        ) {
          throw new Error("Invalid operator alert result.");
        }
      } catch {
        throw createError();
      }
    },
  });
}
