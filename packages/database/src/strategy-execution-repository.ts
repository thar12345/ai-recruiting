import { parseStrategyIndexedValueChecks } from "@provena/application";
import {
  assessStrategyExecutionReadiness,
  type StrategyExecutionReadiness,
  type StrategyIndexedValueCheck,
} from "@provena/application";
import {
  normalizeStrategyContentV1,
  normalizeStrategyContentV2,
  normalizeStrategyContentV3,
} from "@provena/domain";

export type StrategyExecutionQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

export type LoadStrategyExecutionReadinessQuery = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
  roleId: string;
}>;

export type LoadStrategyExecutionReadinessResult =
  StrategyExecutionReadiness | Readonly<{ outcome: "forbidden" | "not_found" }>;

export interface StrategyExecutionReadinessStore {
  readonly loadStrategyExecutionReadiness: (
    query: LoadStrategyExecutionReadinessQuery,
  ) => Promise<LoadStrategyExecutionReadinessResult>;
}

type ErrorFactory = () => Error;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const datePattern = /^\d{4}-\d{2}-\d{2}$/u;
const strategyCrustdataMappingContractId =
  "crust-person-search-2025-11-01.strategy-filters-v1" as const;
const strategyCrustdataMappingContractIdV2 =
  "crust-person-search-2025-11-01.strategy-filters-v2" as const;
const strategyCrustdataMappingContractIdV3 =
  "crust-person-search-2025-11-01.strategy-filters-v3" as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function uuid(value: unknown): string | null {
  return typeof value === "string" && uuidPattern.test(value)
    ? value.toLowerCase()
    : null;
}

function indexedValueChecks(
  value: unknown,
): readonly StrategyIndexedValueCheck[] | null {
  return parseStrategyIndexedValueChecks(value);
}

async function mapReadiness(
  value: unknown,
): Promise<LoadStrategyExecutionReadinessResult> {
  if (!isRecord(value) || typeof value.outcome !== "string") {
    throw new Error("Invalid Strategy execution readiness projection.");
  }
  if (value.outcome === "forbidden") {
    return Object.freeze({ outcome: "forbidden" as const });
  }
  if (value.outcome === "not_found" || value.outcome === "inactive") {
    return Object.freeze({ outcome: "not_found" as const });
  }
  if (value.outcome === "strategy_missing") {
    return Object.freeze({ exactVersionId: null, outcome: "strategy_missing" });
  }
  const exactVersionId = uuid(value.exactVersionId);
  const checks = indexedValueChecks(value.indexedValueChecks);
  const filtersSchemaVersion =
    value.filtersSchemaVersion === null
      ? null
      : typeof value.filtersSchemaVersion === "number" &&
          Number.isSafeInteger(value.filtersSchemaVersion) &&
          value.filtersSchemaVersion >= 1
        ? value.filtersSchemaVersion
        : undefined;
  const mappingContractId =
    value.mappingContractId === null
      ? null
      : typeof value.mappingContractId === "string" &&
          value.mappingContractId.length >= 1 &&
          value.mappingContractId.length <= 200 &&
          value.mappingContractId.trim() === value.mappingContractId
        ? value.mappingContractId
        : undefined;
  const pairIsV1 =
    filtersSchemaVersion === 1 &&
    mappingContractId === strategyCrustdataMappingContractId;
  const pairIsV2 =
    filtersSchemaVersion === 2 &&
    mappingContractId === strategyCrustdataMappingContractIdV2;
  const pairIsV3 =
    filtersSchemaVersion === 3 &&
    mappingContractId === strategyCrustdataMappingContractIdV3;
  const knownPair = pairIsV1 || pairIsV2 || pairIsV3;
  const content = pairIsV1
    ? normalizeStrategyContentV1(value.content)
    : pairIsV2
      ? normalizeStrategyContentV2(value.content)
      : pairIsV3
        ? normalizeStrategyContentV3(value.content)
        : null;
  if (
    exactVersionId === null ||
    checks === null ||
    typeof value.approved !== "boolean" ||
    typeof value.roleActive !== "boolean" ||
    typeof value.upstreamCurrent !== "boolean" ||
    typeof value.asOfDateUtc !== "string" ||
    !datePattern.test(value.asOfDateUtc) ||
    filtersSchemaVersion === undefined ||
    mappingContractId === undefined ||
    value.content === null ||
    (knownPair && (content === null || !content.ok))
  ) {
    throw new Error("Invalid Strategy execution readiness projection.");
  }
  return assessStrategyExecutionReadiness({
    accountContext: value.accountContext,
    approved: value.approved,
    asOfDateUtc: value.asOfDateUtc,
    content: knownPair
      ? content?.ok === true
        ? content.value
        : null
      : value.content,
    exactVersionId,
    filtersSchemaVersion,
    indexedValueChecks: checks,
    mappingContractId,
    roleActive: value.roleActive,
    upstreamCurrent: value.upstreamCurrent,
  });
}

export function createStrategyExecutionRepository(
  execute: StrategyExecutionQueryExecutor,
  createError: ErrorFactory = () =>
    new Error("Strategy execution readiness database unavailable."),
): StrategyExecutionReadinessStore {
  return Object.freeze({
    async loadStrategyExecutionReadiness(
      query: LoadStrategyExecutionReadinessQuery,
    ) {
      try {
        const actorMemberId = uuid(query.actorMemberId);
        const actorAuthUserId = uuid(query.actorAuthUserId);
        const roleId = uuid(query.roleId);
        if (
          actorMemberId === null ||
          actorAuthUserId === null ||
          roleId === null
        ) {
          throw new Error("Invalid Strategy execution readiness input.");
        }
        const rows = await execute`
          select private.load_strategy_execution_readiness(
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
          throw new Error("Invalid Strategy execution readiness result.");
        }
        return await mapReadiness(rows[0].result);
      } catch {
        throw createError();
      }
    },
  });
}
