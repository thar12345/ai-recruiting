import type {
  ApproveStrategyPortResult,
  EditStrategyPortResult,
  PersistStrategyApprovalCommand,
  PersistStrategyEditCommand,
  StrategyReviewCommandStore,
} from "@provena/application";
import { normalizeStrategyReason } from "@provena/domain";

export type StrategyReviewQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

type ErrorFactory = () => Error;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const checksumPattern = /^[0-9a-f]{64}$/u;
const editKeys = Object.freeze([
  "contentChecksum",
  "feedbackEventId",
  "groundingChecksum",
  "outcome",
  "replayed",
  "strategyId",
  "strategyRootLockVersion",
  "strategyVersionId",
  "strategyVersionNumber",
]);
const approvalKeys = Object.freeze([
  "approvalId",
  "approvedAt",
  "outcome",
  "replayed",
  "strategyId",
  "strategyRootLockVersion",
  "strategyVersionId",
  "strategyVersionNumber",
]);
const editFailures = new Set([
  "forbidden",
  "idempotency_conflict",
  "inactive",
  "invalid_content",
  "invalid_reason",
  "not_found",
  "stale",
  "unsupported_schema",
  "upstream_stale",
]);
const approvalFailures = new Set([
  "forbidden",
  "idempotency_conflict",
  "inactive",
  "not_found",
  "stale",
  "unsupported_schema",
  "upstream_stale",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(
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

function oneExactRow(
  value: unknown,
  expected: readonly string[],
): Record<string, unknown> | null {
  return Array.isArray(value) &&
    value.length === 1 &&
    isRecord(value[0]) &&
    hasExactKeys(value[0], expected)
    ? value[0]
    : null;
}

function uuid(value: unknown): string | null {
  return typeof value === "string" && uuidPattern.test(value) ? value : null;
}

function checksum(value: unknown): string | null {
  return typeof value === "string" && checksumPattern.test(value)
    ? value
    : null;
}

function safeInteger(value: unknown, minimum: number): number | null {
  if (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= minimum
  ) {
    return value;
  }
  if (
    typeof value === "bigint" &&
    value >= BigInt(minimum) &&
    value <= BigInt(Number.MAX_SAFE_INTEGER)
  ) {
    return Number(value);
  }
  return null;
}

function validBase(command: PersistStrategyApprovalCommand): boolean {
  return (
    uuid(command.actorAuthUserId) !== null &&
    uuid(command.actorMemberId) !== null &&
    uuid(command.correlationId) !== null &&
    checksum(command.expectedContentChecksum) !== null &&
    uuid(command.expectedCurrentVersionId) !== null &&
    safeInteger(command.expectedRootLockVersion, 0) !== null &&
    uuid(command.idempotencyKey) !== null &&
    uuid(command.roleId) !== null
  );
}

function mapEdit(value: unknown): EditStrategyPortResult {
  const row = oneExactRow(value, editKeys);
  if (row === null || typeof row.outcome !== "string") {
    throw new Error("Invalid Strategy edit result.");
  }
  if (row.outcome === "no_change") {
    if (
      typeof row.replayed !== "boolean" ||
      editKeys.some(
        (key) => key !== "outcome" && key !== "replayed" && row[key] !== null,
      )
    ) {
      throw new Error("Invalid Strategy edit result.");
    }
    return Object.freeze({
      outcome: "no_change" as const,
      replayed: row.replayed,
    });
  }
  if (row.outcome === "created" || row.outcome === "replayed") {
    const strategyId = uuid(row.strategyId);
    const strategyVersionId = uuid(row.strategyVersionId);
    const feedbackEventId = uuid(row.feedbackEventId);
    const contentChecksum = checksum(row.contentChecksum);
    const groundingChecksum = checksum(row.groundingChecksum);
    const strategyVersionNumber = safeInteger(row.strategyVersionNumber, 1);
    const strategyRootLockVersion = safeInteger(row.strategyRootLockVersion, 0);
    if (
      strategyId === null ||
      strategyVersionId === null ||
      feedbackEventId === null ||
      contentChecksum === null ||
      groundingChecksum === null ||
      strategyVersionNumber === null ||
      strategyRootLockVersion === null ||
      row.replayed !== (row.outcome === "replayed")
    ) {
      throw new Error("Invalid Strategy edit result.");
    }
    return Object.freeze({
      contentChecksum,
      feedbackEventId,
      groundingChecksum,
      outcome: row.outcome,
      replayed: row.replayed,
      strategyId,
      strategyRootLockVersion,
      strategyVersionId,
      strategyVersionNumber,
    });
  }
  if (
    !editFailures.has(row.outcome) ||
    row.replayed !== false ||
    editKeys.some(
      (key) => key !== "outcome" && key !== "replayed" && row[key] !== null,
    )
  ) {
    throw new Error("Invalid Strategy edit result.");
  }
  return Object.freeze({
    outcome: row.outcome as Exclude<
      EditStrategyPortResult["outcome"],
      "created" | "no_change" | "replayed"
    >,
  });
}

function mapApproval(value: unknown): ApproveStrategyPortResult {
  const row = oneExactRow(value, approvalKeys);
  if (row === null || typeof row.outcome !== "string") {
    throw new Error("Invalid Strategy approval result.");
  }
  if (row.outcome === "created" || row.outcome === "replayed") {
    const approvalId = uuid(row.approvalId);
    const strategyId = uuid(row.strategyId);
    const strategyVersionId = uuid(row.strategyVersionId);
    const strategyVersionNumber = safeInteger(row.strategyVersionNumber, 1);
    const strategyRootLockVersion = safeInteger(row.strategyRootLockVersion, 0);
    const approvedAt =
      row.approvedAt instanceof Date && !Number.isNaN(row.approvedAt.getTime())
        ? row.approvedAt
        : null;
    if (
      approvalId === null ||
      strategyId === null ||
      strategyVersionId === null ||
      strategyVersionNumber === null ||
      strategyRootLockVersion === null ||
      approvedAt === null ||
      row.replayed !== (row.outcome === "replayed")
    ) {
      throw new Error("Invalid Strategy approval result.");
    }
    return Object.freeze({
      approvalId,
      approvedAt,
      outcome: row.outcome,
      replayed: row.replayed,
      strategyId,
      strategyRootLockVersion,
      strategyVersionId,
      strategyVersionNumber,
    });
  }
  if (
    !approvalFailures.has(row.outcome) ||
    row.replayed !== false ||
    approvalKeys.some(
      (key) => key !== "outcome" && key !== "replayed" && row[key] !== null,
    )
  ) {
    throw new Error("Invalid Strategy approval result.");
  }
  return Object.freeze({
    outcome: row.outcome as Exclude<
      ApproveStrategyPortResult["outcome"],
      "created" | "replayed"
    >,
  });
}

export function createStrategyReviewRepository(
  execute: StrategyReviewQueryExecutor,
  createError: ErrorFactory = () =>
    new Error("Strategy review database unavailable."),
): StrategyReviewCommandStore {
  return Object.freeze({
    async approve(command: PersistStrategyApprovalCommand) {
      try {
        if (!validBase(command))
          throw new Error("Invalid Strategy approval input.");
        const rows = await execute`
          select approved.outcome,
            approved.strategy_id::text as "strategyId",
            approved.approval_id::text as "approvalId",
            approved.strategy_version_id::text as "strategyVersionId",
            approved.strategy_version_number as "strategyVersionNumber",
            approved.strategy_root_lock_version as "strategyRootLockVersion",
            approved.approved_at as "approvedAt",
            approved.replayed
          from private.approve_strategy(
            ${command.actorMemberId}::pg_catalog.uuid,
            ${command.actorAuthUserId}::pg_catalog.uuid,
            ${command.roleId}::pg_catalog.uuid,
            ${command.expectedCurrentVersionId}::pg_catalog.uuid,
            ${command.expectedContentChecksum}::pg_catalog.text,
            ${command.expectedRootLockVersion}::pg_catalog.int8,
            ${command.idempotencyKey}::pg_catalog.uuid,
            ${command.correlationId}::pg_catalog.uuid
          ) approved
        `;
        return mapApproval(rows);
      } catch {
        throw createError();
      }
    },
    async edit(command: PersistStrategyEditCommand) {
      try {
        const reason = normalizeStrategyReason(command.reason);
        if (
          !validBase(command) ||
          reason === null ||
          reason !== command.reason ||
          (command.changeKind !== "filters" &&
            command.changeKind !== "criteria" &&
            command.changeKind !== "hard_exclusion_bundle") ||
          (command.changeKind === "filters" &&
            (command.replacementFilters === null ||
              command.replacementCriteria !== null)) ||
          (command.changeKind === "criteria" &&
            (command.replacementFilters !== null ||
              command.replacementCriteria === null)) ||
          (command.changeKind === "hard_exclusion_bundle" &&
            (command.replacementFilters === null ||
              command.replacementCriteria === null))
        ) {
          throw new Error("Invalid Strategy edit input.");
        }
        const rows = await execute`
          select edited.outcome,
            edited.strategy_id::text as "strategyId",
            edited.strategy_version_id::text as "strategyVersionId",
            edited.strategy_version_number as "strategyVersionNumber",
            edited.feedback_event_id::text as "feedbackEventId",
            edited.content_checksum as "contentChecksum",
            edited.grounding_checksum as "groundingChecksum",
            edited.strategy_root_lock_version as "strategyRootLockVersion",
            edited.replayed
          from private.edit_strategy(
            ${command.actorMemberId}::pg_catalog.uuid,
            ${command.actorAuthUserId}::pg_catalog.uuid,
            ${command.roleId}::pg_catalog.uuid,
            ${command.expectedCurrentVersionId}::pg_catalog.uuid,
            ${command.expectedContentChecksum}::pg_catalog.text,
            ${command.expectedRootLockVersion}::pg_catalog.int8,
            ${command.changeKind}::pg_catalog.text,
            ${command.replacementFilters}::pg_catalog.jsonb,
            ${command.replacementCriteria}::pg_catalog.jsonb,
            ${reason}::pg_catalog.text,
            ${command.idempotencyKey}::pg_catalog.uuid,
            ${command.correlationId}::pg_catalog.uuid
          ) edited
        `;
        return mapEdit(rows);
      } catch {
        throw createError();
      }
    },
  });
}
