import type {
  StrategyGenerationCommandResult,
  StrategyGenerationCommandStore,
  StrategyGenerationRequestCommand,
} from "@provena/application";

export type StrategyGenerationCommandQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

type ErrorFactory = () => Error;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const checksumPattern = /^[0-9a-f]{64}$/u;
const resultKeys = Object.freeze([
  "attemptNumber",
  "companyId",
  "correlationId",
  "jobId",
  "outboxEventId",
  "outcome",
  "replayed",
  "roleId",
  "strategyId",
]);
const failureOutcomes = new Set<
  Exclude<StrategyGenerationCommandResult["outcome"], "created" | "replayed">
>([
  "actor_forbidden",
  "already_active",
  "brain_schema_unavailable",
  "company_brain_unavailable",
  "idempotency_conflict",
  "not_retryable",
  "prompt_unavailable",
  "rate_limited",
  "retry_exhausted",
  "retry_required",
  "role_brain_not_approved",
  "role_not_found",
  "stale",
  "strategy_current",
  "strategy_root_missing",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exactKeys(value: Record<string, unknown>): boolean {
  const actual = Object.keys(value).sort();
  const expected = [...resultKeys].sort();
  return (
    actual.length === expected.length &&
    actual.every((key, index) => key === expected[index])
  );
}

function uuid(value: unknown): string | null {
  return typeof value === "string" && uuidPattern.test(value)
    ? value.toLowerCase()
    : null;
}

function count(value: unknown): number | null {
  if (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 1 &&
    value <= 3
  ) {
    return value;
  }
  if (typeof value === "bigint" && value >= BigInt(1) && value <= BigInt(3)) {
    return Number(value);
  }
  return null;
}

function mapResult(
  value: unknown,
  expected: Readonly<{ correlationId: string; roleId: string }>,
): StrategyGenerationCommandResult {
  if (
    !Array.isArray(value) ||
    value.length !== 1 ||
    !isRecord(value[0]) ||
    !exactKeys(value[0])
  ) {
    throw new Error("Invalid Strategy generation command result.");
  }
  const row = value[0];
  if (row.outcome === "created" || row.outcome === "replayed") {
    const attemptNumber = count(row.attemptNumber);
    const companyId = uuid(row.companyId);
    const correlationId = uuid(row.correlationId);
    const jobId = uuid(row.jobId);
    const outboxEventId = uuid(row.outboxEventId);
    const roleId = uuid(row.roleId);
    const strategyId = uuid(row.strategyId);
    if (
      attemptNumber === null ||
      companyId === null ||
      correlationId === null ||
      jobId === null ||
      outboxEventId === null ||
      roleId !== expected.roleId ||
      (row.outcome === "created" && correlationId !== expected.correlationId) ||
      strategyId === null ||
      row.replayed !== (row.outcome === "replayed")
    ) {
      throw new Error("Invalid Strategy generation command result.");
    }
    return Object.freeze({
      attemptNumber,
      companyId,
      correlationId,
      jobId,
      outcome: row.outcome,
      outboxEventId,
      replayed: row.replayed,
      roleId,
      strategyId,
    });
  }
  if (
    typeof row.outcome !== "string" ||
    !failureOutcomes.has(
      row.outcome as Exclude<
        StrategyGenerationCommandResult["outcome"],
        "created" | "replayed"
      >,
    ) ||
    row.attemptNumber !== null ||
    row.companyId !== null ||
    row.correlationId !== null ||
    row.jobId !== null ||
    row.outboxEventId !== null ||
    row.replayed !== false ||
    row.roleId !== null ||
    row.strategyId !== null
  ) {
    throw new Error("Invalid Strategy generation command result.");
  }
  return Object.freeze({
    attemptNumber: null,
    companyId: null,
    correlationId: null,
    jobId: null,
    outcome: row.outcome as Exclude<
      StrategyGenerationCommandResult["outcome"],
      "created" | "replayed"
    >,
    outboxEventId: null,
    replayed: false,
    roleId: null,
    strategyId: null,
  });
}

function canonicalCommand(command: StrategyGenerationRequestCommand) {
  const actorMemberId = uuid(command.actorMemberId);
  const actorAuthUserId = uuid(command.actorAuthUserId);
  const roleId = uuid(command.roleId);
  const expectedRoleBrainVersionId = uuid(command.expectedRoleBrainVersionId);
  const expectedCompanyBrainVersionId = uuid(
    command.expectedCompanyBrainVersionId,
  );
  const expectedStrategyVersionId =
    command.expectedStrategyVersionId === null
      ? null
      : uuid(command.expectedStrategyVersionId);
  const idempotencyKey = uuid(command.idempotencyKey);
  const correlationId = uuid(command.correlationId);
  if (
    actorMemberId === null ||
    actorAuthUserId === null ||
    roleId === null ||
    expectedRoleBrainVersionId === null ||
    expectedCompanyBrainVersionId === null ||
    (command.expectedStrategyVersionId !== null &&
      expectedStrategyVersionId === null) ||
    !Number.isSafeInteger(command.expectedStrategyLockVersion) ||
    command.expectedStrategyLockVersion < 0 ||
    idempotencyKey === null ||
    correlationId === null
  ) {
    return null;
  }
  return Object.freeze({
    actorAuthUserId,
    actorMemberId,
    correlationId,
    expectedCompanyBrainVersionId,
    expectedRoleBrainVersionId,
    expectedStrategyLockVersion: command.expectedStrategyLockVersion,
    expectedStrategyVersionId,
    idempotencyKey,
    roleId,
  });
}

export function createStrategyGenerationCommandRepository(
  execute: StrategyGenerationCommandQueryExecutor,
  createError: ErrorFactory = () =>
    new Error("Strategy generation database unavailable."),
): StrategyGenerationCommandStore {
  return Object.freeze({
    async requestStrategyGeneration(
      command: Parameters<
        StrategyGenerationCommandStore["requestStrategyGeneration"]
      >[0],
    ) {
      try {
        const input = canonicalCommand(command);
        if (input === null) throw new Error("Invalid Strategy request input.");
        const rows = await execute`
          select requested.outcome,
            requested.company_id::text as "companyId",
            requested.role_id::text as "roleId",
            requested.strategy_id::text as "strategyId",
            requested.job_id::text as "jobId",
            requested.outbox_event_id::text as "outboxEventId",
            requested.correlation_id::text as "correlationId",
            requested.attempt_number as "attemptNumber",
            requested.replayed
          from private.request_strategy_generation(
            ${input.actorMemberId}::pg_catalog.uuid,
            ${input.actorAuthUserId}::pg_catalog.uuid,
            ${input.roleId}::pg_catalog.uuid,
            ${input.expectedRoleBrainVersionId}::pg_catalog.uuid,
            ${input.expectedCompanyBrainVersionId}::pg_catalog.uuid,
            ${input.expectedStrategyVersionId}::pg_catalog.uuid,
            ${input.expectedStrategyLockVersion}::pg_catalog.int8,
            ${input.idempotencyKey}::pg_catalog.uuid,
            ${input.correlationId}::pg_catalog.uuid
          ) as requested
        `;
        return mapResult(rows, input);
      } catch {
        throw createError();
      }
    },
    async retryStrategyGeneration(
      command: Parameters<
        StrategyGenerationCommandStore["retryStrategyGeneration"]
      >[0],
    ) {
      try {
        const input = canonicalCommand(command);
        const terminalJobId = uuid(command.terminalJobId);
        const expectedStrategySnapshotChecksum =
          command.expectedStrategySnapshotChecksum === null
            ? null
            : checksumPattern.test(command.expectedStrategySnapshotChecksum)
              ? command.expectedStrategySnapshotChecksum
              : undefined;
        if (
          input === null ||
          terminalJobId === null ||
          expectedStrategySnapshotChecksum === undefined ||
          (expectedStrategySnapshotChecksum === null) !==
            (input.expectedStrategyVersionId === null)
        ) {
          throw new Error("Invalid Strategy retry input.");
        }
        const rows = await execute`
          select retried.outcome,
            retried.company_id::text as "companyId",
            retried.role_id::text as "roleId",
            retried.strategy_id::text as "strategyId",
            retried.job_id::text as "jobId",
            retried.outbox_event_id::text as "outboxEventId",
            retried.correlation_id::text as "correlationId",
            retried.attempt_number as "attemptNumber",
            retried.replayed
          from private.retry_strategy_generation(
            ${input.actorMemberId}::pg_catalog.uuid,
            ${input.actorAuthUserId}::pg_catalog.uuid,
            ${input.roleId}::pg_catalog.uuid,
            ${terminalJobId}::pg_catalog.uuid,
            ${input.expectedRoleBrainVersionId}::pg_catalog.uuid,
            ${input.expectedCompanyBrainVersionId}::pg_catalog.uuid,
            ${input.expectedStrategyVersionId}::pg_catalog.uuid,
            ${expectedStrategySnapshotChecksum}::pg_catalog.text,
            ${input.expectedStrategyLockVersion}::pg_catalog.int8,
            ${input.idempotencyKey}::pg_catalog.uuid,
            ${input.correlationId}::pg_catalog.uuid
          ) as retried
        `;
        return mapResult(rows, input);
      } catch {
        throw createError();
      }
    },
  });
}
