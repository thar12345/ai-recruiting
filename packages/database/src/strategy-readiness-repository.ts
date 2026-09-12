import type {
  ApprovedStrategyForSourcingStore,
  LoadApprovedStrategyForSourcingQuery,
} from "@provena/application";
import {
  normalizeStrategyContentV1,
  normalizeStrategyContentV2,
  normalizeStrategyContentV3,
  normalizeStrategyGroundingManifestV1,
  normalizeStrategyGroundingManifestV2,
  normalizeStrategyGroundingManifestV3,
  strategyReadinessFailureReasons,
} from "@provena/domain";

export type StrategyReadinessQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

type ErrorFactory = () => Error;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const checksumPattern = /^[0-9a-f]{64}$/u;
const strategyCrustdataMappingContractId =
  "crust-person-search-2025-11-01.strategy-filters-v1" as const;
const strategyCrustdataMappingContractIdV2 =
  "crust-person-search-2025-11-01.strategy-filters-v2" as const;
const strategyCrustdataMappingContractIdV3 =
  "crust-person-search-2025-11-01.strategy-filters-v3" as const;
const resultKeys = Object.freeze([
  "approvalId",
  "approvedAt",
  "companyBrainVersionId",
  "companyId",
  "contentChecksum",
  "criteriaJson",
  "criteriaSchemaVersion",
  "filtersJson",
  "filtersSchemaVersion",
  "groundingChecksum",
  "groundingJson",
  "mappingContractId",
  "outcome",
  "roleBrainVersionId",
  "roleId",
  "strategyId",
  "strategyRootLockVersion",
  "strategyVersionId",
]);
const notReadyReasons = new Set<string>(strategyReadinessFailureReasons);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exactRow(value: unknown): Record<string, unknown> | null {
  if (!Array.isArray(value) || value.length !== 1 || !isRecord(value[0])) {
    return null;
  }
  const actual = Object.keys(value[0]).sort();
  const expected = [...resultKeys].sort();
  return actual.length === expected.length &&
    actual.every((key, index) => key === expected[index])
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

function mapReadiness(value: unknown) {
  const row = exactRow(value);
  if (row === null || typeof row.outcome !== "string") {
    throw new Error("Invalid approved Strategy projection.");
  }
  if (notReadyReasons.has(row.outcome)) {
    if (resultKeys.some((key) => key !== "outcome" && row[key] !== null)) {
      throw new Error("Invalid approved Strategy projection.");
    }
    return Object.freeze({
      outcome: row.outcome as (typeof strategyReadinessFailureReasons)[number],
    });
  }
  if (row.outcome !== "ready") {
    throw new Error("Invalid approved Strategy projection.");
  }
  const approvalId = uuid(row.approvalId);
  const companyBrainVersionId = uuid(row.companyBrainVersionId);
  const companyId = uuid(row.companyId);
  const contentChecksum = checksum(row.contentChecksum);
  const groundingChecksum = checksum(row.groundingChecksum);
  const roleBrainVersionId = uuid(row.roleBrainVersionId);
  const roleId = uuid(row.roleId);
  const strategyId = uuid(row.strategyId);
  const strategyVersionId = uuid(row.strategyVersionId);
  const strategyRootLockVersion = lockVersion(row.strategyRootLockVersion);
  const approvedAt =
    row.approvedAt instanceof Date && !Number.isNaN(row.approvedAt.getTime())
      ? row.approvedAt.toISOString()
      : null;
  const isV1Pair =
    row.filtersSchemaVersion === 1 &&
    row.mappingContractId === strategyCrustdataMappingContractId;
  const isV2Pair =
    row.filtersSchemaVersion === 2 &&
    row.mappingContractId === strategyCrustdataMappingContractIdV2;
  const isV3Pair =
    row.filtersSchemaVersion === 3 &&
    row.mappingContractId === strategyCrustdataMappingContractIdV3;
  if (
    approvalId === null ||
    approvedAt === null ||
    companyBrainVersionId === null ||
    companyId === null ||
    contentChecksum === null ||
    row.criteriaSchemaVersion !== 1 ||
    groundingChecksum === null ||
    roleBrainVersionId === null ||
    roleId === null ||
    strategyId === null ||
    strategyRootLockVersion === null ||
    strategyVersionId === null
  ) {
    throw new Error("Invalid approved Strategy projection.");
  }
  const common = {
    approvalId,
    approvedAt,
    companyBrainVersionId,
    companyId,
    contentChecksum,
    criteriaSchemaVersion: 1 as const,
    groundingChecksum,
    outcome: "ready" as const,
    roleBrainVersionId,
    roleId,
    strategyId,
    strategyRootLockVersion,
    strategyVersionId,
  };
  if (isV3Pair) {
    const content = normalizeStrategyContentV3({
      criteria: row.criteriaJson,
      filters: row.filtersJson,
    });
    if (!content.ok) throw new Error("Invalid approved Strategy projection.");
    const grounding = normalizeStrategyGroundingManifestV3(
      row.groundingJson,
      content.value,
    );
    if (!grounding.ok) {
      throw new Error("Invalid approved Strategy projection.");
    }
    return Object.freeze({
      ...common,
      content: content.value,
      filtersSchemaVersion: 3 as const,
      grounding: grounding.value,
      mappingContractId: strategyCrustdataMappingContractIdV3,
    });
  }
  if (isV2Pair) {
    const content = normalizeStrategyContentV2({
      criteria: row.criteriaJson,
      filters: row.filtersJson,
    });
    if (!content.ok) throw new Error("Invalid approved Strategy projection.");
    const grounding = normalizeStrategyGroundingManifestV2(
      row.groundingJson,
      content.value,
    );
    if (!grounding.ok) {
      throw new Error("Invalid approved Strategy projection.");
    }
    return Object.freeze({
      ...common,
      content: content.value,
      filtersSchemaVersion: 2 as const,
      grounding: grounding.value,
      mappingContractId: strategyCrustdataMappingContractIdV2,
    });
  }
  if (isV1Pair) {
    const content = normalizeStrategyContentV1({
      criteria: row.criteriaJson,
      filters: row.filtersJson,
    });
    if (!content.ok) throw new Error("Invalid approved Strategy projection.");
    const grounding = normalizeStrategyGroundingManifestV1(
      row.groundingJson,
      content.value,
    );
    if (!grounding.ok) {
      throw new Error("Invalid approved Strategy projection.");
    }
    return Object.freeze({
      ...common,
      content: content.value,
      filtersSchemaVersion: 1 as const,
      grounding: grounding.value,
      mappingContractId: strategyCrustdataMappingContractId,
    });
  }
  throw new Error("Invalid approved Strategy projection.");
}

export function createStrategyReadinessRepository(
  execute: StrategyReadinessQueryExecutor,
  createError: ErrorFactory = () =>
    new Error("Strategy readiness database unavailable."),
): ApprovedStrategyForSourcingStore {
  return Object.freeze({
    async loadApprovedForSourcing({
      roleId,
    }: LoadApprovedStrategyForSourcingQuery) {
      try {
        if (uuid(roleId) === null) {
          throw new Error("Invalid Strategy readiness input.");
        }
        const rows = await execute`
          select loaded.outcome,
            loaded.role_id::text as "roleId",
            loaded.company_id::text as "companyId",
            loaded.strategy_id::text as "strategyId",
            loaded.strategy_version_id::text as "strategyVersionId",
            loaded.strategy_root_lock_version as "strategyRootLockVersion",
            loaded.content_checksum as "contentChecksum",
            loaded.grounding_checksum as "groundingChecksum",
            loaded.filters_schema_version as "filtersSchemaVersion",
            loaded.criteria_schema_version as "criteriaSchemaVersion",
            loaded.filters_json as "filtersJson",
            loaded.criteria_json as "criteriaJson",
            loaded.grounding_json as "groundingJson",
            loaded.mapping_contract_id as "mappingContractId",
            loaded.role_brain_version_id::text as "roleBrainVersionId",
            loaded.company_brain_version_id::text as "companyBrainVersionId",
            loaded.approval_id::text as "approvalId",
            loaded.approved_at as "approvedAt"
          from private.load_approved_strategy_for_sourcing(
            ${roleId}::pg_catalog.uuid
          ) loaded
        `;
        return mapReadiness(rows);
      } catch {
        throw createError();
      }
    },
  });
}
