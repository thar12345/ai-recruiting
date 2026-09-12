import type {
  PersistStrategyCompatibilityReviewCommand,
  PersistStrategyCompatibilityReviewResult,
  StrategyCompatibilityReviewStore,
} from "@provena/application";
import {
  normalizeStrategyContentV1,
  normalizeStrategyContentV2,
} from "@provena/domain";

export type StrategyCompatibilityQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

type ErrorFactory = () => Error;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const checksumPattern = /^[0-9a-f]{64}$/u;
const strategyCrustdataMappingContractId =
  "crust-person-search-2025-11-01.strategy-filters-v1" as const;
const strategyCrustdataMappingContractIdV2 =
  "crust-person-search-2025-11-01.strategy-filters-v2" as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function uuid(value: unknown): string | null {
  return typeof value === "string" && uuidPattern.test(value)
    ? value.toLowerCase()
    : null;
}

function checksum(value: unknown): string | null {
  return typeof value === "string" && checksumPattern.test(value)
    ? value
    : null;
}

function lockVersion(value: unknown): number | null {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) {
    return value;
  }
  if (
    typeof value === "bigint" &&
    value >= BigInt(0) &&
    value <= BigInt(Number.MAX_SAFE_INTEGER)
  ) {
    return Number(value);
  }
  return null;
}

function invalidBase(): never {
  throw new Error("Invalid Strategy compatibility base projection.");
}

/** A compatibility base is a historical V1 or V2 Strategy; V3 needs no review. */
function mapBase(value: unknown) {
  if (!isRecord(value) || typeof value.outcome !== "string") invalidBase();
  if (value.outcome !== "loaded") {
    return Object.freeze({
      outcome: value.outcome === "forbidden" ? "forbidden" : "not_found",
    } as const);
  }
  const companyBrainVersionId = uuid(value.companyBrainVersionId);
  const contentChecksum = checksum(value.contentChecksum);
  const roleBrainVersionId = uuid(value.roleBrainVersionId);
  const rootLockVersion = lockVersion(value.strategyRootLockVersion);
  const strategyId = uuid(value.strategyId);
  const strategyVersionId = uuid(value.strategyVersionId);
  if (
    companyBrainVersionId === null ||
    contentChecksum === null ||
    roleBrainVersionId === null ||
    rootLockVersion === null ||
    strategyId === null ||
    strategyVersionId === null
  ) {
    invalidBase();
  }
  const common = {
    companyBrainVersionId,
    contentChecksum,
    roleBrainVersionId,
    rootLockVersion,
    strategyId,
    strategyVersionId,
  };
  if (
    value.filtersSchemaVersion === 1 &&
    value.mappingContractId === strategyCrustdataMappingContractId
  ) {
    const content = normalizeStrategyContentV1(value.content);
    if (!content.ok) invalidBase();
    return Object.freeze({
      base: Object.freeze({
        ...common,
        content: content.value,
        filtersSchemaVersion: 1 as const,
        mappingContractId: strategyCrustdataMappingContractId,
      }),
      outcome: "loaded" as const,
    });
  }
  if (
    value.filtersSchemaVersion === 2 &&
    value.mappingContractId === strategyCrustdataMappingContractIdV2
  ) {
    const content = normalizeStrategyContentV2(value.content);
    if (!content.ok) invalidBase();
    return Object.freeze({
      base: Object.freeze({
        ...common,
        content: content.value,
        filtersSchemaVersion: 2 as const,
        mappingContractId: strategyCrustdataMappingContractIdV2,
      }),
      outcome: "loaded" as const,
    });
  }
  return invalidBase();
}

function mapConfirm(value: unknown): PersistStrategyCompatibilityReviewResult {
  if (!Array.isArray(value) || value.length !== 1 || !isRecord(value[0])) {
    throw new Error("Invalid Strategy compatibility confirmation result.");
  }
  const row = value[0];
  if (row.outcome === "created" || row.outcome === "replayed") {
    const contentChecksum = checksum(row.contentChecksum);
    const feedbackEventId = uuid(row.feedbackEventId);
    const groundingChecksum = checksum(row.groundingChecksum);
    const strategyId = uuid(row.strategyId);
    const strategyRootLockVersion = lockVersion(row.strategyRootLockVersion);
    const strategyVersionId = uuid(row.strategyVersionId);
    const strategyVersionNumber = lockVersion(row.strategyVersionNumber);
    if (
      contentChecksum === null ||
      feedbackEventId === null ||
      groundingChecksum === null ||
      strategyId === null ||
      strategyRootLockVersion === null ||
      strategyVersionId === null ||
      strategyVersionNumber === null ||
      row.replayed !== (row.outcome === "replayed")
    ) {
      throw new Error("Invalid Strategy compatibility confirmation result.");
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
  if (row.outcome === "no_change" && row.replayed === false) {
    return Object.freeze({ outcome: "no_change" as const, replayed: false });
  }
  const failures = new Set([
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
  const normalized =
    row.outcome === "invalid_request" ||
    row.outcome === "warning_acknowledgement_required"
      ? "invalid_content"
      : row.outcome;
  if (typeof normalized !== "string" || !failures.has(normalized)) {
    throw new Error("Invalid Strategy compatibility confirmation result.");
  }
  return Object.freeze({
    outcome: normalized as Exclude<
      PersistStrategyCompatibilityReviewResult,
      { outcome: "created" | "no_change" | "replayed" }
    >["outcome"],
  });
}

export function createStrategyCompatibilityRepository(
  execute: StrategyCompatibilityQueryExecutor,
  createError: ErrorFactory = () =>
    new Error("Strategy compatibility database unavailable."),
): StrategyCompatibilityReviewStore {
  return Object.freeze({
    async loadCompatibilityReviewBase(
      command: Parameters<
        StrategyCompatibilityReviewStore["loadCompatibilityReviewBase"]
      >[0],
    ) {
      try {
        const actorMemberId = uuid(command.actorMemberId);
        const actorAuthUserId = uuid(command.actorAuthUserId);
        const roleId = uuid(command.roleId);
        if (
          actorMemberId === null ||
          actorAuthUserId === null ||
          roleId === null
        ) {
          throw new Error("Invalid Strategy compatibility base input.");
        }
        const rows = await execute`
          select private.load_strategy_compatibility_review_base(
            ${actorMemberId}::pg_catalog.uuid,
            ${actorAuthUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid
          ) as result
        `;
        if (
          !Array.isArray(rows) ||
          rows.length !== 1 ||
          !isRecord(rows[0]) ||
          Object.keys(rows[0]).length !== 1
        ) {
          throw new Error("Invalid Strategy compatibility base result.");
        }
        return mapBase(rows[0].result);
      } catch {
        throw createError();
      }
    },
    async confirmCompatibilityReview(
      command: PersistStrategyCompatibilityReviewCommand,
    ) {
      try {
        const ids = [
          command.actorMemberId,
          command.actorAuthUserId,
          command.roleId,
          command.expectedCurrentVersionId,
          command.baseRoleBrainVersionId,
          command.baseCompanyBrainVersionId,
          command.idempotencyKey,
          command.correlationId,
        ].map(uuid);
        if (
          ids.some((value) => value === null) ||
          !checksumPattern.test(command.expectedContentChecksum) ||
          !checksumPattern.test(command.proposalChecksum) ||
          !Number.isSafeInteger(command.expectedRootLockVersion) ||
          command.expectedRootLockVersion < 0
        ) {
          throw new Error("Invalid Strategy compatibility confirmation input.");
        }
        const rows = await execute`
          select confirmed.outcome,
            confirmed.strategy_id::text as "strategyId",
            confirmed.strategy_version_id::text as "strategyVersionId",
            confirmed.strategy_version_number as "strategyVersionNumber",
            confirmed.feedback_event_id::text as "feedbackEventId",
            confirmed.content_checksum as "contentChecksum",
            confirmed.grounding_checksum as "groundingChecksum",
            confirmed.strategy_root_lock_version as "strategyRootLockVersion",
            confirmed.replayed
          from private.confirm_strategy_compatibility_review(
            ${ids[0]}::pg_catalog.uuid,
            ${ids[1]}::pg_catalog.uuid,
            ${ids[2]}::pg_catalog.uuid,
            ${ids[3]}::pg_catalog.uuid,
            ${command.expectedContentChecksum}::pg_catalog.text,
            ${command.expectedFiltersSchemaVersion}::pg_catalog.int4,
            ${command.expectedMappingContractId}::pg_catalog.text,
            ${command.expectedRootLockVersion}::pg_catalog.int8,
            ${ids[4]}::pg_catalog.uuid,
            ${ids[5]}::pg_catalog.uuid,
            ${JSON.stringify(command.afterState)}::jsonb,
            ${command.targetFiltersSchemaVersion}::pg_catalog.int4,
            ${command.targetMappingContractId}::pg_catalog.text,
            ${JSON.stringify(command.warnings)}::jsonb,
            ${command.reason}::pg_catalog.text,
            ${command.warningAcknowledged}::pg_catalog.bool,
            ${command.proposalChecksum}::pg_catalog.text,
            ${ids[6]}::pg_catalog.uuid,
            ${ids[7]}::pg_catalog.uuid
          ) as confirmed
        `;
        return mapConfirm(rows);
      } catch {
        throw createError();
      }
    },
  });
}
