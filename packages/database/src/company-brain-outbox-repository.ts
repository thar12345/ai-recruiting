import type {
  CompanyBrainOutboxDispatchPort,
  OutboxFinalizationOutcome,
} from "@provena/application";
import { companyBrainOutboxEventType } from "@provena/application";

export type CompanyBrainOutboxQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

type ErrorFactory = () => Error;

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

function exactKeys(
  value: Record<string, unknown>,
  expected: readonly string[],
) {
  const actual = Object.keys(value).sort();
  const sorted = [...expected].sort();
  return (
    actual.length === sorted.length &&
    actual.every((key, index) => key === sorted[index])
  );
}

function uuid(value: unknown): string | null {
  return typeof value === "string" && uuidPattern.test(value)
    ? value.toLowerCase()
    : null;
}

function validDate(value: unknown): value is Date {
  return value instanceof Date && !Number.isNaN(value.getTime());
}

function finalization(value: unknown): OutboxFinalizationOutcome {
  if (
    !Array.isArray(value) ||
    value.length !== 1 ||
    !isRecord(value[0]) ||
    !exactKeys(value[0], ["outcome"]) ||
    (value[0].outcome !== "claim_lost" && value[0].outcome !== "finalized")
  ) {
    throw new Error("Invalid Company Brain outbox result.");
  }
  return value[0].outcome;
}

export function createCompanyBrainOutboxRepository(
  execute: CompanyBrainOutboxQueryExecutor,
  createError: ErrorFactory = () =>
    new Error("Company Brain outbox database unavailable."),
): CompanyBrainOutboxDispatchPort {
  return Object.freeze({
    async recoverCompanyBrainGenerations(batchSize: number) {
      try {
        if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 25) {
          throw new Error("Invalid Company Brain recovery input.");
        }
        const rows = await execute`
          select recovered.job_id::text as "jobId",
            recovered.outbox_event_id::text as "outboxEventId",
            recovered.outcome
          from private.recover_company_brain_generations(
            ${batchSize}::pg_catalog.integer
          ) as recovered
        `;
        if (!Array.isArray(rows) || rows.length > batchSize) {
          throw new Error("Invalid Company Brain recovery result.");
        }
        return Object.freeze(
          rows.map((row) => {
            if (
              !isRecord(row) ||
              !exactKeys(row, ["jobId", "outboxEventId", "outcome"])
            ) {
              throw new Error("Invalid Company Brain recovery result.");
            }
            const jobId = uuid(row.jobId);
            const outboxEventId =
              row.outboxEventId === null ? null : uuid(row.outboxEventId);
            if (
              jobId === null ||
              (row.outboxEventId !== null && outboxEventId === null) ||
              (row.outcome !== "dead_lettered" &&
                row.outcome !== "requeued_expired" &&
                row.outcome !== "requeued_preclaim")
            ) {
              throw new Error("Invalid Company Brain recovery result.");
            }
            return Object.freeze({
              jobId,
              outboxEventId,
              outcome: row.outcome,
            });
          }),
        );
      } catch {
        throw createError();
      }
    },
    async claimCompanyBrainOutboxEvents(
      input: Parameters<
        CompanyBrainOutboxDispatchPort["claimCompanyBrainOutboxEvents"]
      >[0],
    ) {
      try {
        const claimToken = uuid(input.claimToken);
        if (
          !Number.isInteger(input.batchSize) ||
          input.batchSize < 1 ||
          input.batchSize > 50 ||
          input.leaseSeconds !== 300 ||
          claimToken === null ||
          !workerIdPattern.test(input.workerId) ||
          !validDate(input.now)
        ) {
          throw new Error("Invalid Company Brain outbox claim input.");
        }
        const rows = await execute`
          select claimed.id::text as "id",
            claimed.event_type as "eventType",
            claimed.payload_json as "payload",
            claimed.payload_schema_version as "payloadSchemaVersion",
            claimed.attempt_count as "attemptCount",
            claimed.first_eligible_at as "firstEligibleAt",
            claimed.returned_claim_token::text as "claimToken",
            claimed.lease_expires_at as "leaseExpiresAt"
          from private.claim_company_brain_outbox_events(
            ${input.batchSize}::pg_catalog.integer,
            ${input.leaseSeconds}::pg_catalog.integer,
            ${input.workerId}::pg_catalog.text,
            ${claimToken}::pg_catalog.uuid
          ) as claimed
        `;
        if (!Array.isArray(rows) || rows.length > input.batchSize) {
          throw new Error("Invalid Company Brain outbox claim result.");
        }
        const ids = new Set<string>();
        return Object.freeze(
          rows.map((row) => {
            if (!isRecord(row) || !exactKeys(row, claimedKeys)) {
              throw new Error("Invalid Company Brain outbox claim result.");
            }
            const id = uuid(row.id);
            const returnedToken = uuid(row.claimToken);
            if (
              id === null ||
              ids.has(id) ||
              returnedToken !== claimToken ||
              row.eventType !== companyBrainOutboxEventType ||
              row.payload === undefined ||
              !Number.isInteger(row.payloadSchemaVersion) ||
              (row.payloadSchemaVersion as number) < 1 ||
              !Number.isInteger(row.attemptCount) ||
              (row.attemptCount as number) < 0 ||
              !validDate(row.firstEligibleAt) ||
              !validDate(row.leaseExpiresAt) ||
              row.leaseExpiresAt.getTime() <= input.now.getTime()
            ) {
              throw new Error("Invalid Company Brain outbox claim result.");
            }
            ids.add(id);
            return Object.freeze({
              attemptCount: row.attemptCount as number,
              claimToken: returnedToken,
              eventType: companyBrainOutboxEventType,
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
    async markCompanyBrainOutboxPublished(
      input: Parameters<
        CompanyBrainOutboxDispatchPort["markCompanyBrainOutboxPublished"]
      >[0],
    ) {
      try {
        const id = uuid(input.id);
        const claimToken = uuid(input.claimToken);
        const externalEventId = uuid(input.externalEventId);
        if (
          id === null ||
          claimToken === null ||
          externalEventId !== id ||
          !validDate(input.now)
        ) {
          throw new Error("Invalid Company Brain outbox publication input.");
        }
        const rows = await execute`
          select published.outcome
          from private.mark_company_brain_outbox_published(
            ${id}::pg_catalog.uuid,
            ${claimToken}::pg_catalog.uuid,
            ${externalEventId}::pg_catalog.uuid,
            ${input.now}::pg_catalog.timestamptz
          ) as published
        `;
        return finalization(rows);
      } catch {
        throw createError();
      }
    },
    async failCompanyBrainOutboxEvent(
      input: Parameters<
        CompanyBrainOutboxDispatchPort["failCompanyBrainOutboxEvent"]
      >[0],
    ) {
      try {
        const id = uuid(input.id);
        const claimToken = uuid(input.claimToken);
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
          throw new Error("Invalid Company Brain outbox failure input.");
        }
        const rows = await execute`
          select failed.outcome
          from private.fail_company_brain_outbox_event(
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
        return finalization(rows);
      } catch {
        throw createError();
      }
    },
  });
}
