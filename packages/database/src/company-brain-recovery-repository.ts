import type {
  CompanyBrainRecoveryCommandResult,
  CompanyBrainRecoveryPort,
} from "@provena/application";

export type CompanyBrainRecoveryQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

type ErrorFactory = () => Error;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const resultKeys = [
  "companyBrainId",
  "jobId",
  "outboxEventId",
  "outcome",
  "replayed",
] as const;
const failureOutcomes = new Set([
  "active_job_exists",
  "actor_forbidden",
  "already_exists",
  "conflict",
  "idempotency_conflict",
  "not_found",
  "not_retryable",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function uuid(value: unknown): string | null {
  return typeof value === "string" && uuidPattern.test(value)
    ? value.toLowerCase()
    : null;
}

function mapResult(value: unknown): CompanyBrainRecoveryCommandResult {
  if (!Array.isArray(value) || value.length !== 1 || !isRecord(value[0])) {
    throw new Error("Invalid Company Brain recovery result.");
  }
  const row = value[0];
  const actualKeys = Object.keys(row).sort();
  const expectedKeys = [...resultKeys].sort();
  if (
    actualKeys.length !== expectedKeys.length ||
    actualKeys.some((key, index) => key !== expectedKeys[index])
  ) {
    throw new Error("Invalid Company Brain recovery result.");
  }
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
      throw new Error("Invalid Company Brain recovery result.");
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
    throw new Error("Invalid Company Brain recovery result.");
  }
  return Object.freeze({
    companyBrainId: null,
    jobId: null,
    outcome: row.outcome as Exclude<
      CompanyBrainRecoveryCommandResult["outcome"],
      "created" | "replayed"
    >,
    outboxEventId: null,
    replayed: false,
  });
}

export function createCompanyBrainRecoveryRepository(
  execute: CompanyBrainRecoveryQueryExecutor,
  createError: ErrorFactory = () =>
    new Error("Company Brain recovery database unavailable."),
): CompanyBrainRecoveryPort {
  return Object.freeze({
    async startCompanyBrainGeneration(
      command: Parameters<
        CompanyBrainRecoveryPort["startCompanyBrainGeneration"]
      >[0],
    ) {
      try {
        const actorMemberId = uuid(command.actorMemberId);
        const actorAuthUserId = uuid(command.actorAuthUserId);
        const companyId = uuid(command.companyId);
        const idempotencyKey = uuid(command.idempotencyKey);
        const correlationId = uuid(command.correlationId);
        if (
          actorMemberId === null ||
          actorAuthUserId === null ||
          companyId === null ||
          idempotencyKey === null ||
          correlationId === null
        ) {
          throw new Error("Invalid Company Brain start input.");
        }
        const rows = await execute`
          select started.outcome,
            started.company_brain_id::text as "companyBrainId",
            started.job_id::text as "jobId",
            started.outbox_event_id::text as "outboxEventId",
            started.replayed
          from private.start_company_brain_generation(
            ${actorMemberId}::pg_catalog.uuid,
            ${actorAuthUserId}::pg_catalog.uuid,
            ${companyId}::pg_catalog.uuid,
            ${idempotencyKey}::pg_catalog.uuid,
            ${correlationId}::pg_catalog.uuid
          ) as started
        `;
        return mapResult(rows);
      } catch {
        throw createError();
      }
    },
    async retryCompanyBrainGeneration(
      command: Parameters<
        CompanyBrainRecoveryPort["retryCompanyBrainGeneration"]
      >[0],
    ) {
      try {
        const actorMemberId = uuid(command.actorMemberId);
        const actorAuthUserId = uuid(command.actorAuthUserId);
        const companyId = uuid(command.companyId);
        const expectedTerminalJobId = uuid(command.expectedTerminalJobId);
        const idempotencyKey = uuid(command.idempotencyKey);
        const correlationId = uuid(command.correlationId);
        if (
          actorMemberId === null ||
          actorAuthUserId === null ||
          companyId === null ||
          expectedTerminalJobId === null ||
          idempotencyKey === null ||
          correlationId === null ||
          !Number.isSafeInteger(command.expectedLockVersion) ||
          command.expectedLockVersion < 0
        ) {
          throw new Error("Invalid Company Brain retry input.");
        }
        const rows = await execute`
          select retried.outcome,
            retried.company_brain_id::text as "companyBrainId",
            retried.job_id::text as "jobId",
            retried.outbox_event_id::text as "outboxEventId",
            retried.replayed
          from private.retry_company_brain_generation(
            ${actorMemberId}::pg_catalog.uuid,
            ${actorAuthUserId}::pg_catalog.uuid,
            ${companyId}::pg_catalog.uuid,
            ${command.expectedLockVersion}::pg_catalog.int8,
            ${expectedTerminalJobId}::pg_catalog.uuid,
            ${idempotencyKey}::pg_catalog.uuid,
            ${correlationId}::pg_catalog.uuid
          ) as retried
        `;
        return mapResult(rows);
      } catch {
        throw createError();
      }
    },
  });
}
