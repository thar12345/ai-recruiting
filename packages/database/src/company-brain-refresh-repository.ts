import type {
  CompanyBrainRefreshCommandResult,
  CompanyBrainRefreshPort,
  EnqueuedCompanyBrainRefresh,
} from "@provena/application";

export type CompanyBrainRefreshQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

type ErrorFactory = () => Error;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const requestKeys = [
  "companyBrainId",
  "jobId",
  "outboxEventId",
  "outcome",
  "replayed",
] as const;
const enqueueKeys = ["companyBrainId", "jobId", "outboxEventId"] as const;
const failureOutcomes = new Set([
  "active_job_exists",
  "actor_forbidden",
  "conflict",
  "idempotency_conflict",
  "no_refreshable_sections",
  "not_due",
  "not_found",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exactKeys(
  value: Record<string, unknown>,
  expected: readonly string[],
): boolean {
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

function mapRequest(value: unknown): CompanyBrainRefreshCommandResult {
  if (
    !Array.isArray(value) ||
    value.length !== 1 ||
    !isRecord(value[0]) ||
    !exactKeys(value[0], requestKeys)
  ) {
    throw new Error("Invalid Company Brain refresh result.");
  }
  const row = value[0];
  if (row.outcome === "created" || row.outcome === "replayed") {
    const companyBrainId = uuid(row.companyBrainId);
    const jobId = uuid(row.jobId);
    const outboxEventId = uuid(row.outboxEventId);
    if (
      companyBrainId === null ||
      jobId === null ||
      outboxEventId === null ||
      row.replayed !== (row.outcome === "replayed")
    ) {
      throw new Error("Invalid Company Brain refresh result.");
    }
    return Object.freeze({
      companyBrainId,
      jobId,
      outcome: row.outcome,
      outboxEventId,
      replayed: row.replayed,
    });
  }
  if (
    typeof row.outcome !== "string" ||
    !failureOutcomes.has(row.outcome) ||
    row.companyBrainId !== null ||
    row.jobId !== null ||
    row.outboxEventId !== null ||
    row.replayed !== false
  ) {
    throw new Error("Invalid Company Brain refresh result.");
  }
  return Object.freeze({
    companyBrainId: null,
    jobId: null,
    outcome: row.outcome as Exclude<
      CompanyBrainRefreshCommandResult["outcome"],
      "created" | "replayed"
    >,
    outboxEventId: null,
    replayed: false,
  });
}

function mapEnqueued(value: unknown): readonly EnqueuedCompanyBrainRefresh[] {
  if (!Array.isArray(value) || value.length > 25) {
    throw new Error("Invalid Company Brain refresh sweep result.");
  }
  return Object.freeze(
    value.map((entry) => {
      if (!isRecord(entry) || !exactKeys(entry, enqueueKeys)) {
        throw new Error("Invalid Company Brain refresh sweep result.");
      }
      const companyBrainId = uuid(entry.companyBrainId);
      const jobId = uuid(entry.jobId);
      const outboxEventId = uuid(entry.outboxEventId);
      if (companyBrainId === null || jobId === null || outboxEventId === null) {
        throw new Error("Invalid Company Brain refresh sweep result.");
      }
      return Object.freeze({ companyBrainId, jobId, outboxEventId });
    }),
  );
}

export function createCompanyBrainRefreshRepository(
  execute: CompanyBrainRefreshQueryExecutor,
  createError: ErrorFactory = () =>
    new Error("Company Brain refresh database unavailable."),
): CompanyBrainRefreshPort {
  return Object.freeze({
    async enqueueDueCompanyBrainRefreshes(
      command: Parameters<
        CompanyBrainRefreshPort["enqueueDueCompanyBrainRefreshes"]
      >[0],
    ) {
      try {
        const correlationId = uuid(command.correlationId);
        if (
          !Number.isSafeInteger(command.batchSize) ||
          command.batchSize < 1 ||
          command.batchSize > 25 ||
          correlationId === null
        ) {
          throw new Error("Invalid Company Brain refresh sweep input.");
        }
        const rows = await execute`
          select enqueued.company_brain_id::text as "companyBrainId",
            enqueued.job_id::text as "jobId",
            enqueued.outbox_event_id::text as "outboxEventId"
          from private.enqueue_due_company_brain_refreshes(
            ${command.batchSize}::pg_catalog.integer,
            ${correlationId}::pg_catalog.uuid
          ) as enqueued
        `;
        return mapEnqueued(rows);
      } catch {
        throw createError();
      }
    },
    async requestCompanyBrainRefresh(
      command: Parameters<
        CompanyBrainRefreshPort["requestCompanyBrainRefresh"]
      >[0],
    ) {
      try {
        const actorAuthUserId = uuid(command.actorAuthUserId);
        const actorMemberId = uuid(command.actorMemberId);
        const companyId = uuid(command.companyId);
        const correlationId = uuid(command.correlationId);
        const expectedCurrentVersionId = uuid(command.expectedCurrentVersionId);
        const expectedTerminalRefreshJobId =
          command.expectedTerminalRefreshJobId === null
            ? null
            : uuid(command.expectedTerminalRefreshJobId);
        const idempotencyKey = uuid(command.idempotencyKey);
        if (
          actorAuthUserId === null ||
          actorMemberId === null ||
          companyId === null ||
          correlationId === null ||
          expectedCurrentVersionId === null ||
          (command.expectedTerminalRefreshJobId !== null &&
            expectedTerminalRefreshJobId === null) ||
          idempotencyKey === null ||
          !Number.isSafeInteger(command.expectedLockVersion) ||
          command.expectedLockVersion < 0
        ) {
          throw new Error("Invalid Company Brain refresh input.");
        }
        const rows = await execute`
          select requested.outcome,
            requested.company_brain_id::text as "companyBrainId",
            requested.job_id::text as "jobId",
            requested.outbox_event_id::text as "outboxEventId",
            requested.replayed
          from private.request_company_brain_refresh(
            ${actorMemberId}::pg_catalog.uuid,
            ${actorAuthUserId}::pg_catalog.uuid,
            ${companyId}::pg_catalog.uuid,
            ${command.expectedLockVersion}::pg_catalog.int8,
            ${expectedCurrentVersionId}::pg_catalog.uuid,
            ${expectedTerminalRefreshJobId}::pg_catalog.uuid,
            ${idempotencyKey}::pg_catalog.uuid,
            ${correlationId}::pg_catalog.uuid
          ) as requested
        `;
        return mapRequest(rows);
      } catch {
        throw createError();
      }
    },
  });
}
