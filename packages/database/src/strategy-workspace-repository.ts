import { createHash } from "node:crypto";

import {
  strategyGenerationMappingContractId,
  type StrategyReadStore,
  type StrategyWorkspaceAiRunSnapshot,
  type StrategyWorkspaceApprovalSnapshot,
  type StrategyWorkspaceBrainSnapshot,
  type StrategyWorkspaceCompanyBrainSnapshot,
  type StrategyWorkspaceGenerationRefusal,
  type StrategyWorkspaceGenerationRoutePoolsSnapshot,
  type StrategyWorkspaceGenerationSnapshot,
  type StrategyWorkspacePortResult,
  type StrategyWorkspaceSnapshot,
  type StrategyWorkspaceUnavailableReason,
  type StrategyWorkspaceVersionSnapshot,
} from "@provena/application";
import {
  canonicalStrategyContentJson,
  canonicalStrategyContentJsonV2,
  canonicalStrategyContentJsonV3,
  canonicalStrategyGroundingJson,
  normalizeStrategyContentV1,
  normalizeStrategyContentV2,
  normalizeStrategyContentV3,
  normalizeStrategyGroundingManifestV1,
  normalizeStrategyGroundingManifestV2,
  normalizeStrategyGroundingManifestV3,
  renderStrategyCriteriaV1,
  renderStrategyFiltersV1,
  renderStrategyFiltersV2,
  renderStrategyFiltersV3,
  roleLifecycleStatuses,
  strategyRegenerationReasons,
  strategyWorkspaceStates,
  type RoleLifecycleStatus,
  type StrategyCreationChannel,
  type StrategyRegenerationReason,
} from "@provena/domain";

export type StrategyWorkspaceQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

type ErrorFactory = () => Error;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const checksumPattern = /^[0-9a-f]{64}$/u;
const safeCodePattern = /^[a-z0-9][a-z0-9_]{0,63}$/u;
const strategyCrustdataMappingContractIdV2 =
  "crust-person-search-2025-11-01.strategy-filters-v2" as const;
const strategyCrustdataMappingContractIdV3 =
  "crust-person-search-2025-11-01.strategy-filters-v3" as const;

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}
const workspaceKeys = ["outcome", "workspaceJson"] as const;
const snapshotKeys = [
  "company",
  "companyBrain",
  "currentVersion",
  "generationEligible",
  "generationRoutePools",
  "latestApproval",
  "latestGeneration",
  "regenerationReason",
  "role",
  "roleBrain",
  "state",
  "strategy",
  "unavailableReason",
] as const;
const versionKeys = [
  "aiRun",
  "companyBrainVersionId",
  "content",
  "contentChecksum",
  "createdAt",
  "creationChannel",
  "criteriaDisplayText",
  "criteriaSchemaVersion",
  "filtersDisplayText",
  "filtersSchemaVersion",
  "grounding",
  "groundingChecksum",
  "id",
  "initiatedByMemberId",
  "mappingContractId",
  "parentVersionId",
  "reason",
  "roleBrainVersionId",
  "schemaVersion",
  "snapshotChecksum",
  "versionNumber",
] as const;
const generationKeys = [
  "attemptNumber",
  "completedAt",
  "correlationId",
  "createdAt",
  "errorCode",
  "executionAttemptCount",
  "heartbeatAt",
  "jobId",
  "leaseExpiresAt",
  "outboxEventId",
  "promptVersionId",
  "refusals",
  "retryEligible",
  "startedAt",
  "status",
  "triggerKind",
] as const;
const closedRefusalCodePattern = /^[a-z][a-z0-9_]{0,79}$/u;

function mapGenerationRefusals(
  value: unknown,
): StrategyWorkspaceGenerationRefusal[] | null {
  if (!Array.isArray(value) || value.length > 6) return null;
  const refusals: StrategyWorkspaceGenerationRefusal[] = [];
  for (const item of value) {
    if (
      !isRecord(item) ||
      !exactKeys(item, [
        "errorCode",
        "executionAttemptNumber",
        "iteration",
        "validationErrorCode",
      ]) ||
      typeof item.errorCode !== "string" ||
      !closedRefusalCodePattern.test(item.errorCode) ||
      integer(item.executionAttemptNumber, 1, 6) === null ||
      (item.iteration !== null && integer(item.iteration, 0, 2) === null) ||
      (item.validationErrorCode !== null &&
        (typeof item.validationErrorCode !== "string" ||
          !closedRefusalCodePattern.test(item.validationErrorCode)))
    ) {
      return null;
    }
    refusals.push(
      Object.freeze({
        errorCode: item.errorCode,
        executionAttemptNumber: item.executionAttemptNumber as number,
        iteration: item.iteration as number | null,
        validationErrorCode: item.validationErrorCode as string | null,
      }),
    );
  }
  return refusals;
}
const unavailableReasons = new Set<StrategyWorkspaceUnavailableReason>([
  "brain_schema_unavailable",
  "company_brain_unavailable",
  "prompt_unavailable",
  "role_brain_not_approved",
  "role_or_company_inactive",
  "strategy_root_missing",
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

function nullableUuid(value: unknown): string | null | undefined {
  return value === null ? null : (uuid(value) ?? undefined);
}

function integer(
  value: unknown,
  minimum: number,
  maximum: number,
): number | null {
  if (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= minimum &&
    value <= maximum
  ) {
    return value;
  }
  if (
    typeof value === "bigint" &&
    value >= BigInt(minimum) &&
    value <= BigInt(maximum)
  ) {
    return Number(value);
  }
  return null;
}

function text(
  value: unknown,
  maximum: number,
  allowEmpty = false,
): string | null {
  return typeof value === "string" &&
    value.length <= maximum &&
    (allowEmpty || value.trim().length >= 1)
    ? value
    : null;
}

function date(value: unknown): Date | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return new Date(value.getTime());
  }
  if (typeof value !== "string") return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function nullableDate(value: unknown): Date | null | undefined {
  return value === null ? null : (date(value) ?? undefined);
}

function mapAiRun(value: unknown): StrategyWorkspaceAiRunSnapshot | null {
  if (value === null) return null;
  if (
    !isRecord(value) ||
    !exactKeys(value, [
      "id",
      "inputTokenCount",
      "model",
      "outputTokenCount",
      "promptVersionId",
      "provider",
      "usageMeasurementStatus",
    ])
  ) {
    throw new Error("Invalid Strategy workspace AI run.");
  }
  const id = uuid(value.id);
  const promptVersionId = uuid(value.promptVersionId);
  const model = text(value.model, 255);
  const provider = text(value.provider, 64);
  const inputTokenCount = integer(value.inputTokenCount, 0, 100_000_000);
  const outputTokenCount = integer(value.outputTokenCount, 0, 100_000_000);
  if (
    id === null ||
    promptVersionId === null ||
    model === null ||
    provider === null ||
    inputTokenCount === null ||
    outputTokenCount === null ||
    (value.usageMeasurementStatus !== "reported" &&
      value.usageMeasurementStatus !== "unknown") ||
    (value.usageMeasurementStatus === "unknown" &&
      (inputTokenCount !== 0 || outputTokenCount !== 0))
  ) {
    throw new Error("Invalid Strategy workspace AI run.");
  }
  return Object.freeze({
    id,
    inputTokenCount,
    model,
    outputTokenCount,
    promptVersionId,
    provider,
    usageMeasurementStatus: value.usageMeasurementStatus,
  });
}

function mapVersion(value: unknown): StrategyWorkspaceVersionSnapshot | null {
  if (value === null) return null;
  if (!isRecord(value) || !exactKeys(value, versionKeys)) {
    throw new Error("Invalid Strategy workspace version.");
  }
  const id = uuid(value.id);
  const parentVersionId = nullableUuid(value.parentVersionId);
  const roleBrainVersionId = uuid(value.roleBrainVersionId);
  const companyBrainVersionId = nullableUuid(value.companyBrainVersionId);
  const initiatedByMemberId = nullableUuid(value.initiatedByMemberId);
  const createdAt = date(value.createdAt);
  const versionNumber = integer(
    value.versionNumber,
    1,
    Number.MAX_SAFE_INTEGER,
  );
  const filtersDisplayText = text(value.filtersDisplayText, 50_000, true);
  const criteriaDisplayText = text(value.criteriaDisplayText, 50_000, true);
  const reason = value.reason === null ? null : text(value.reason, 500);
  const aiRun = mapAiRun(value.aiRun);
  const snapshotChecksum =
    typeof value.snapshotChecksum === "string" &&
    checksumPattern.test(value.snapshotChecksum)
      ? value.snapshotChecksum
      : null;
  if (
    id === null ||
    parentVersionId === undefined ||
    roleBrainVersionId === null ||
    companyBrainVersionId === undefined ||
    initiatedByMemberId === undefined ||
    createdAt === null ||
    versionNumber === null ||
    filtersDisplayText === null ||
    criteriaDisplayText === null ||
    snapshotChecksum === null ||
    (value.reason !== null && reason === null) ||
    (value.schemaVersion !== 1 && value.schemaVersion !== 2)
  ) {
    throw new Error("Invalid Strategy workspace version.");
  }

  if (value.schemaVersion === 1) {
    if (
      value.content !== null ||
      value.contentChecksum !== null ||
      value.creationChannel !== null ||
      value.criteriaSchemaVersion !== null ||
      value.filtersSchemaVersion !== null ||
      value.grounding !== null ||
      value.groundingChecksum !== null ||
      value.mappingContractId !== null
    ) {
      throw new Error("Invalid legacy Strategy workspace version.");
    }
    return Object.freeze({
      aiRun,
      companyBrainVersionId,
      content: null,
      contentChecksum: null,
      createdAt,
      creationChannel: null,
      criteriaDisplayText,
      criteriaSchemaVersion: null,
      filtersDisplayText,
      filtersSchemaVersion: null,
      grounding: null,
      groundingChecksum: null,
      id,
      initiatedByMemberId,
      mappingContractId: null,
      parentVersionId,
      reason,
      roleBrainVersionId,
      schemaVersion: 1,
      snapshotChecksum,
      versionNumber,
    });
  }

  const pairIsV1 =
    value.filtersSchemaVersion === 1 &&
    value.mappingContractId === strategyGenerationMappingContractId;
  const pairIsV2 =
    value.filtersSchemaVersion === 2 &&
    value.mappingContractId === strategyCrustdataMappingContractIdV2;
  const pairIsV3 =
    value.filtersSchemaVersion === 3 &&
    value.mappingContractId === strategyCrustdataMappingContractIdV3;
  const parsedContent = (() => {
    if (pairIsV1) {
      const parsed = normalizeStrategyContentV1(value.content);
      return parsed.ok
        ? Object.freeze({ content: parsed.value, version: 1 as const })
        : null;
    }
    if (pairIsV2) {
      const parsed = normalizeStrategyContentV2(value.content);
      return parsed.ok
        ? Object.freeze({ content: parsed.value, version: 2 as const })
        : null;
    }
    if (pairIsV3) {
      const parsed = normalizeStrategyContentV3(value.content);
      return parsed.ok
        ? Object.freeze({ content: parsed.value, version: 3 as const })
        : null;
    }
    return null;
  })();
  if (parsedContent === null) {
    throw new Error("Invalid Strategy workspace content.");
  }
  const creationChannel = value.creationChannel;
  if (
    creationChannel !== "agent_confirmed" &&
    creationChannel !== "brain_generation" &&
    creationChannel !== "compatibility_review" &&
    creationChannel !== "expansion_confirmed" &&
    creationChannel !== "feedback_confirmed" &&
    creationChannel !== "direct_edit"
  ) {
    throw new Error("Invalid Strategy workspace creation channel.");
  }
  const grounding =
    parsedContent.version === 1
      ? normalizeStrategyGroundingManifestV1(
          value.grounding,
          parsedContent.content,
          creationChannel,
        )
      : parsedContent.version === 2
        ? normalizeStrategyGroundingManifestV2(
            value.grounding,
            parsedContent.content,
            creationChannel,
          )
        : normalizeStrategyGroundingManifestV3(
            value.grounding,
            parsedContent.content,
            creationChannel,
          );
  const contentChecksum =
    typeof value.contentChecksum === "string" &&
    checksumPattern.test(value.contentChecksum)
      ? value.contentChecksum
      : null;
  const groundingChecksum =
    typeof value.groundingChecksum === "string" &&
    checksumPattern.test(value.groundingChecksum)
      ? value.groundingChecksum
      : null;
  const expectedContentChecksum = sha256(
    parsedContent.version === 1
      ? canonicalStrategyContentJson(
          parsedContent.content,
          strategyGenerationMappingContractId,
        )
      : parsedContent.version === 2
        ? canonicalStrategyContentJsonV2(
            parsedContent.content,
            strategyCrustdataMappingContractIdV2,
          )
        : canonicalStrategyContentJsonV3(
            parsedContent.content,
            strategyCrustdataMappingContractIdV3,
          ),
  );
  const expectedFiltersDisplayText =
    parsedContent.version === 1
      ? renderStrategyFiltersV1(parsedContent.content.filters)
      : parsedContent.version === 2
        ? renderStrategyFiltersV2(parsedContent.content.filters)
        : renderStrategyFiltersV3(parsedContent.content.filters);
  const expectedGroundingChecksum = grounding.ok
    ? sha256(canonicalStrategyGroundingJson(grounding.value))
    : null;
  if (
    !grounding.ok ||
    companyBrainVersionId === null ||
    initiatedByMemberId === null ||
    value.criteriaSchemaVersion !== 1 ||
    contentChecksum === null ||
    contentChecksum !== expectedContentChecksum ||
    snapshotChecksum !== contentChecksum ||
    groundingChecksum === null ||
    groundingChecksum !== expectedGroundingChecksum ||
    filtersDisplayText !== expectedFiltersDisplayText ||
    criteriaDisplayText !==
      renderStrategyCriteriaV1(parsedContent.content.criteria) ||
    ((creationChannel === "compatibility_review" ||
      creationChannel === "expansion_confirmed" ||
      creationChannel === "feedback_confirmed") &&
      !pairIsV2 &&
      !pairIsV3) ||
    (creationChannel === "brain_generation" &&
      (aiRun === null || reason !== null)) ||
    (creationChannel !== "brain_generation" && reason === null)
  ) {
    throw new Error("Invalid Strategy workspace version.");
  }
  return Object.freeze({
    aiRun,
    companyBrainVersionId,
    content: parsedContent.content,
    contentChecksum,
    createdAt,
    creationChannel: creationChannel as StrategyCreationChannel,
    criteriaDisplayText,
    criteriaSchemaVersion: 1,
    filtersDisplayText,
    filtersSchemaVersion: parsedContent.version,
    grounding: grounding.value,
    groundingChecksum,
    id,
    initiatedByMemberId,
    mappingContractId:
      parsedContent.version === 1
        ? strategyGenerationMappingContractId
        : parsedContent.version === 2
          ? strategyCrustdataMappingContractIdV2
          : strategyCrustdataMappingContractIdV3,
    parentVersionId,
    reason,
    roleBrainVersionId,
    schemaVersion: 2,
    snapshotChecksum,
    versionNumber,
  });
}

function mapApproval(value: unknown): StrategyWorkspaceApprovalSnapshot | null {
  if (value === null) return null;
  if (
    !isRecord(value) ||
    !exactKeys(value, [
      "approvedAt",
      "approvedByMemberId",
      "contentChecksum",
      "id",
      "versionId",
    ])
  ) {
    throw new Error("Invalid Strategy workspace approval.");
  }
  const id = uuid(value.id);
  const versionId = uuid(value.versionId);
  const approvedByMemberId = uuid(value.approvedByMemberId);
  const approvedAt = date(value.approvedAt);
  const contentChecksum =
    value.contentChecksum === null
      ? null
      : typeof value.contentChecksum === "string" &&
          checksumPattern.test(value.contentChecksum)
        ? value.contentChecksum
        : undefined;
  if (
    id === null ||
    versionId === null ||
    approvedByMemberId === null ||
    approvedAt === null ||
    contentChecksum === undefined
  ) {
    throw new Error("Invalid Strategy workspace approval.");
  }
  return Object.freeze({
    approvedAt,
    approvedByMemberId,
    contentChecksum,
    id,
    versionId,
  });
}

function mapGeneration(
  value: unknown,
): StrategyWorkspaceGenerationSnapshot | null {
  if (value === null) return null;
  if (!isRecord(value) || !exactKeys(value, generationKeys)) {
    throw new Error("Invalid Strategy workspace generation.");
  }
  const jobId = uuid(value.jobId);
  const outboxEventId = uuid(value.outboxEventId);
  const correlationId = uuid(value.correlationId);
  const promptVersionId = uuid(value.promptVersionId);
  const attemptNumber = integer(value.attemptNumber, 1, 3);
  const executionAttemptCount = integer(value.executionAttemptCount, 0, 6);
  const createdAt = date(value.createdAt);
  const startedAt = nullableDate(value.startedAt);
  const heartbeatAt = nullableDate(value.heartbeatAt);
  const leaseExpiresAt = nullableDate(value.leaseExpiresAt);
  const completedAt = nullableDate(value.completedAt);
  const errorCode =
    value.errorCode === null
      ? null
      : typeof value.errorCode === "string" &&
          safeCodePattern.test(value.errorCode)
        ? value.errorCode
        : undefined;
  if (
    jobId === null ||
    outboxEventId === null ||
    correlationId === null ||
    promptVersionId === null ||
    attemptNumber === null ||
    executionAttemptCount === null ||
    createdAt === null ||
    startedAt === undefined ||
    heartbeatAt === undefined ||
    leaseExpiresAt === undefined ||
    completedAt === undefined ||
    errorCode === undefined ||
    typeof value.retryEligible !== "boolean" ||
    (value.status !== "cancelled" &&
      value.status !== "dead_lettered" &&
      value.status !== "failed" &&
      value.status !== "pending" &&
      value.status !== "processing" &&
      value.status !== "succeeded") ||
    (value.triggerKind !== "strategy_initial" &&
      value.triggerKind !== "strategy_manual_retry" &&
      value.triggerKind !== "strategy_regeneration") ||
    (value.status === "cancelled" ||
      value.status === "dead_lettered" ||
      value.status === "failed" ||
      value.status === "succeeded") !==
      (completedAt !== null) ||
    (executionAttemptCount > 0 &&
      (startedAt === null || heartbeatAt === null)) ||
    (startedAt !== null && executionAttemptCount === 0) ||
    (value.status === "pending" &&
      executionAttemptCount === 0 &&
      (startedAt !== null || heartbeatAt !== null)) ||
    (value.status === "pending" &&
      executionAttemptCount > 0 &&
      errorCode === null) ||
    (value.status === "processing" &&
      (startedAt === null ||
        heartbeatAt === null ||
        leaseExpiresAt === null ||
        executionAttemptCount < 1 ||
        errorCode !== null ||
        value.retryEligible)) ||
    (value.status !== "processing" && leaseExpiresAt !== null) ||
    (value.status === "succeeded" &&
      (startedAt === null ||
        heartbeatAt === null ||
        errorCode !== null ||
        value.retryEligible)) ||
    ((value.status === "cancelled" ||
      value.status === "dead_lettered" ||
      value.status === "failed") &&
      errorCode === null) ||
    (value.retryEligible &&
      value.status !== "failed" &&
      value.status !== "dead_lettered")
  ) {
    throw new Error("Invalid Strategy workspace generation.");
  }
  const refusals = mapGenerationRefusals(value.refusals);
  if (refusals === null) {
    throw new Error("Invalid Strategy workspace generation.");
  }
  return Object.freeze({
    attemptNumber,
    completedAt,
    correlationId,
    createdAt,
    errorCode,
    executionAttemptCount,
    heartbeatAt,
    jobId,
    leaseExpiresAt,
    outboxEventId,
    promptVersionId,
    refusals: Object.freeze(refusals),
    retryEligible: value.retryEligible,
    startedAt,
    status: value.status,
    triggerKind: value.triggerKind,
  });
}

function mapRoleBrain(value: unknown): StrategyWorkspaceBrainSnapshot {
  if (
    !isRecord(value) ||
    !exactKeys(value, [
      "currentSchemaVersion",
      "currentVersionId",
      "id",
      "latestApprovedVersionId",
    ])
  ) {
    throw new Error("Invalid Strategy workspace Role Brain.");
  }
  const id = uuid(value.id);
  const currentVersionId = nullableUuid(value.currentVersionId);
  const latestApprovedVersionId = nullableUuid(value.latestApprovedVersionId);
  const currentSchemaVersion =
    value.currentSchemaVersion === null
      ? null
      : integer(value.currentSchemaVersion, 1, Number.MAX_SAFE_INTEGER);
  if (
    id === null ||
    currentVersionId === undefined ||
    latestApprovedVersionId === undefined ||
    (value.currentSchemaVersion !== null && currentSchemaVersion === null) ||
    (currentVersionId === null) !== (currentSchemaVersion === null)
  ) {
    throw new Error("Invalid Strategy workspace Role Brain.");
  }
  return Object.freeze({
    currentSchemaVersion,
    currentVersionId,
    id,
    latestApprovedVersionId,
  });
}

function mapCompanyBrain(
  value: unknown,
): StrategyWorkspaceCompanyBrainSnapshot {
  if (
    !isRecord(value) ||
    !exactKeys(value, [
      "coverageState",
      "currentSchemaVersion",
      "currentVersionId",
      "id",
    ])
  ) {
    throw new Error("Invalid Strategy workspace Company Brain.");
  }
  const id = nullableUuid(value.id);
  const currentVersionId = nullableUuid(value.currentVersionId);
  const currentSchemaVersion =
    value.currentSchemaVersion === null
      ? null
      : integer(value.currentSchemaVersion, 1, Number.MAX_SAFE_INTEGER);
  if (
    id === undefined ||
    currentVersionId === undefined ||
    (value.currentSchemaVersion !== null && currentSchemaVersion === null) ||
    (currentVersionId === null) !== (currentSchemaVersion === null) ||
    (value.coverageState !== "all_supported" &&
      value.coverageState !== "all_unknown" &&
      value.coverageState !== "partial" &&
      value.coverageState !== "unavailable") ||
    (id === null && currentVersionId !== null)
  ) {
    throw new Error("Invalid Strategy workspace Company Brain.");
  }
  return Object.freeze({
    coverageState: value.coverageState,
    currentSchemaVersion,
    currentVersionId,
    id,
  });
}

const routeIdPattern = /^[a-z][a-z0-9_]{0,63}$/u;

function poolBand(totalCount: number) {
  return totalCount > 50_000
    ? ("too_broad" as const)
    : totalCount < 50
      ? ("too_narrow" as const)
      : ("within_range" as const);
}

function mapGenerationRoutePools(
  value: unknown,
): StrategyWorkspaceGenerationRoutePoolsSnapshot | null {
  if (value === null) return null;
  if (
    !isRecord(value) ||
    !exactKeys(value, ["routes", "versionId"]) ||
    uuid(value.versionId) === null ||
    !Array.isArray(value.routes) ||
    value.routes.length < 1 ||
    value.routes.length > 4
  ) {
    throw new Error("Invalid Strategy workspace route pools.");
  }
  const routes = value.routes.map((route) => {
    if (
      !isRecord(route) ||
      !exactKeys(route, [
        "band",
        "poolState",
        "refinement",
        "routeId",
        "totalCount",
      ]) ||
      (route.routeId !== null &&
        (typeof route.routeId !== "string" ||
          !routeIdPattern.test(route.routeId)))
    ) {
      throw new Error("Invalid Strategy workspace route pools.");
    }
    const routeId = route.routeId as string | null;
    if (route.poolState === "unmeasured") {
      if (
        route.totalCount !== null ||
        route.band !== null ||
        route.refinement !== null
      ) {
        throw new Error("Invalid Strategy workspace route pools.");
      }
      return Object.freeze({
        band: null,
        poolState: "unmeasured" as const,
        refinement: null,
        routeId,
        totalCount: null,
      });
    }
    const totalCount = integer(route.totalCount, 0, Number.MAX_SAFE_INTEGER);
    const refinement = route.refinement;
    if (
      route.poolState !== "measured" ||
      totalCount === null ||
      route.band !== poolBand(totalCount) ||
      (refinement !== null &&
        (!isRecord(refinement) ||
          !exactKeys(refinement, [
            "errorCode",
            "outcome",
            "validationErrorCode",
          ]) ||
          refinement.outcome !== "regeneration_refused" ||
          route.band === "within_range" ||
          typeof refinement.errorCode !== "string" ||
          !closedRefusalCodePattern.test(refinement.errorCode) ||
          (refinement.validationErrorCode !== null &&
            (typeof refinement.validationErrorCode !== "string" ||
              !closedRefusalCodePattern.test(
                refinement.validationErrorCode,
              )))))
    ) {
      throw new Error("Invalid Strategy workspace route pools.");
    }
    return Object.freeze({
      band: poolBand(totalCount),
      poolState: "measured" as const,
      refinement:
        refinement === null
          ? null
          : Object.freeze({
              errorCode: refinement.errorCode as string,
              outcome: "regeneration_refused" as const,
              validationErrorCode: refinement.validationErrorCode as
                string | null,
            }),
      routeId,
      totalCount,
    });
  });
  return Object.freeze({
    routes: Object.freeze(routes),
    versionId: uuid(value.versionId)!,
  });
}

function mapSnapshot(
  value: unknown,
  outcome: "not_started" | "ready" | "unavailable",
  expectedRoleId: string,
): StrategyWorkspaceSnapshot {
  if (!isRecord(value) || !exactKeys(value, snapshotKeys)) {
    throw new Error("Invalid Strategy workspace snapshot.");
  }
  if (
    !isRecord(value.company) ||
    !exactKeys(value.company, ["id", "name", "status"]) ||
    !isRecord(value.role) ||
    !exactKeys(value.role, ["id", "status", "title"])
  ) {
    throw new Error("Invalid Strategy workspace identity.");
  }
  const companyId = uuid(value.company.id);
  const companyName = text(value.company.name, 500);
  const roleId = uuid(value.role.id);
  const roleTitle = text(value.role.title, 500);
  const roleStatus =
    typeof value.role.status === "string" &&
    roleLifecycleStatuses.includes(value.role.status as RoleLifecycleStatus)
      ? (value.role.status as RoleLifecycleStatus)
      : null;
  const strategy =
    value.strategy === null
      ? null
      : isRecord(value.strategy) &&
          exactKeys(value.strategy, ["id", "lockVersion"])
        ? (() => {
            const id = uuid(value.strategy.id);
            const lockVersion = integer(
              value.strategy.lockVersion,
              0,
              Number.MAX_SAFE_INTEGER,
            );
            return id === null || lockVersion === null
              ? undefined
              : Object.freeze({ id, lockVersion });
          })()
        : undefined;
  const unavailableReason =
    value.unavailableReason === null
      ? null
      : typeof value.unavailableReason === "string" &&
          unavailableReasons.has(
            value.unavailableReason as StrategyWorkspaceUnavailableReason,
          )
        ? (value.unavailableReason as StrategyWorkspaceUnavailableReason)
        : undefined;
  const regenerationReason =
    value.regenerationReason === null
      ? null
      : typeof value.regenerationReason === "string" &&
          strategyRegenerationReasons.includes(
            value.regenerationReason as StrategyRegenerationReason,
          )
        ? (value.regenerationReason as StrategyRegenerationReason)
        : undefined;
  if (
    regenerationReason === undefined ||
    companyId === null ||
    companyName === null ||
    (value.company.status !== "active" &&
      value.company.status !== "archived") ||
    roleId !== expectedRoleId ||
    roleTitle === null ||
    roleStatus === null ||
    strategy === undefined ||
    unavailableReason === undefined ||
    typeof value.generationEligible !== "boolean" ||
    typeof value.state !== "string" ||
    !strategyWorkspaceStates.includes(value.state as never) ||
    (outcome === "not_started" && value.state !== "not_started") ||
    (outcome === "unavailable" && value.state !== "unavailable") ||
    (outcome === "ready" && value.state === "unavailable") ||
    (outcome === "unavailable") !== (unavailableReason !== null) ||
    (strategy === null) !== (unavailableReason === "strategy_root_missing")
  ) {
    throw new Error("Invalid Strategy workspace snapshot.");
  }
  const currentVersion = mapVersion(value.currentVersion);
  const generationRoutePools = mapGenerationRoutePools(
    value.generationRoutePools,
  );
  if (
    generationRoutePools !== null &&
    generationRoutePools.versionId !== currentVersion?.id
  ) {
    throw new Error("Invalid Strategy workspace route pools.");
  }
  const latestApproval = mapApproval(value.latestApproval);
  const latestGeneration = mapGeneration(value.latestGeneration);
  const roleBrain = mapRoleBrain(value.roleBrain);
  const companyBrain = mapCompanyBrain(value.companyBrain);
  const state = value.state as StrategyWorkspaceSnapshot["state"];
  const generationIsActive =
    latestGeneration?.status === "pending" ||
    latestGeneration?.status === "processing";
  const stateAllowsActiveGeneration =
    state === "queued" ||
    state === "processing" ||
    state === "retrying" ||
    (state === "unavailable" && unavailableReason !== null);
  const generationIsTerminalFailure =
    latestGeneration?.status === "dead_lettered" ||
    latestGeneration?.status === "failed";
  const generationPermitsNotStarted =
    latestGeneration === null ||
    (latestGeneration.status === "cancelled" &&
      !latestGeneration.retryEligible) ||
    (generationIsTerminalFailure && !latestGeneration.retryEligible);
  const roleBrainIsReady =
    roleBrain.currentVersionId !== null &&
    roleBrain.currentSchemaVersion === 1 &&
    roleBrain.latestApprovedVersionId === roleBrain.currentVersionId;
  const companyBrainIsReady =
    companyBrain.id !== null &&
    companyBrain.currentVersionId !== null &&
    companyBrain.currentSchemaVersion === 2 &&
    companyBrain.coverageState !== "unavailable";
  const upstreamIsCurrent =
    currentVersion !== null &&
    currentVersion.schemaVersion === 2 &&
    roleBrainIsReady &&
    companyBrainIsReady &&
    currentVersion.roleBrainVersionId === roleBrain.currentVersionId &&
    currentVersion.companyBrainVersionId === companyBrain.currentVersionId;
  const identityIsActive =
    value.company.status === "active" && roleStatus !== "archived";
  const exactCurrentApproval =
    currentVersion !== null &&
    latestApproval !== null &&
    latestApproval.versionId === currentVersion.id &&
    latestApproval.contentChecksum === currentVersion.contentChecksum;
  if (
    state === "conflict" ||
    ((outcome === "not_started" || outcome === "ready") && !identityIsActive) ||
    (outcome === "not_started" &&
      (currentVersion !== null ||
        !generationPermitsNotStarted ||
        latestApproval !== null ||
        strategy === null ||
        !value.generationEligible)) ||
    (outcome === "ready" &&
      (state === "not_started" || state === "unavailable")) ||
    (value.generationEligible &&
      (!identityIsActive || !roleBrainIsReady || !companyBrainIsReady)) ||
    (regenerationReason !== null && !upstreamIsCurrent) ||
    (value.generationEligible &&
      state !== "not_started" &&
      state !== "stale" &&
      (regenerationReason === null ||
        (state !== "approved" &&
          state !== "generated_unreviewed" &&
          state !== "changed_unreviewed"))) ||
    ((state === "queued" || state === "processing" || state === "retrying") &&
      !generationIsActive) ||
    (generationIsActive && !stateAllowsActiveGeneration) ||
    (state === "queued" &&
      (latestGeneration?.status !== "pending" ||
        latestGeneration.attemptNumber !== 1 ||
        latestGeneration.executionAttemptCount !== 0 ||
        latestGeneration.errorCode !== null ||
        latestGeneration.startedAt !== null ||
        latestGeneration.heartbeatAt !== null)) ||
    (state === "processing" &&
      (latestGeneration?.status !== "processing" ||
        latestGeneration.attemptNumber !== 1 ||
        latestGeneration.executionAttemptCount !== 1)) ||
    (state === "retrying" &&
      latestGeneration !== null &&
      latestGeneration.attemptNumber === 1 &&
      ((latestGeneration.status === "pending" &&
        latestGeneration.executionAttemptCount === 0 &&
        latestGeneration.errorCode === null) ||
        (latestGeneration.status === "processing" &&
          latestGeneration.executionAttemptCount === 1))) ||
    (state === "failed" &&
      (currentVersion !== null || !generationIsTerminalFailure)) ||
    ((state === "generated_unreviewed" ||
      state === "changed_unreviewed" ||
      state === "approved" ||
      state === "stale") &&
      currentVersion === null) ||
    (state === "generated_unreviewed" &&
      (currentVersion?.creationChannel !== "brain_generation" ||
        !upstreamIsCurrent ||
        exactCurrentApproval)) ||
    (state === "changed_unreviewed" &&
      (currentVersion?.creationChannel === "brain_generation" ||
        !upstreamIsCurrent ||
        exactCurrentApproval)) ||
    (state === "stale" && upstreamIsCurrent) ||
    (state === "approved" &&
      (currentVersion === null || !upstreamIsCurrent || !exactCurrentApproval))
  ) {
    throw new Error("Invalid Strategy workspace state.");
  }
  return Object.freeze({
    company: Object.freeze({
      id: companyId,
      name: companyName,
      status: value.company.status,
    }),
    companyBrain,
    currentVersion,
    generationEligible: value.generationEligible,
    generationRoutePools,
    latestApproval,
    latestGeneration,
    regenerationReason,
    role: Object.freeze({ id: roleId, status: roleStatus, title: roleTitle }),
    roleBrain,
    state,
    strategy,
    unavailableReason,
  });
}

function mapWorkspace(
  value: unknown,
  expectedRoleId: string,
): StrategyWorkspacePortResult {
  if (
    !Array.isArray(value) ||
    value.length !== 1 ||
    !isRecord(value[0]) ||
    !exactKeys(value[0], workspaceKeys)
  ) {
    throw new Error("Invalid Strategy workspace result.");
  }
  const row = value[0];
  if (row.outcome === "actor_forbidden" || row.outcome === "not_found") {
    if (row.workspaceJson !== null) {
      throw new Error("Invalid Strategy workspace result.");
    }
    return Object.freeze({ outcome: row.outcome });
  }
  if (
    row.outcome !== "not_started" &&
    row.outcome !== "ready" &&
    row.outcome !== "unavailable"
  ) {
    throw new Error("Invalid Strategy workspace result.");
  }
  return Object.freeze({
    outcome: row.outcome,
    workspace: mapSnapshot(row.workspaceJson, row.outcome, expectedRoleId),
  });
}

export function createStrategyWorkspaceRepository(
  execute: StrategyWorkspaceQueryExecutor,
  createError: ErrorFactory = () =>
    new Error("Strategy workspace database unavailable."),
): StrategyReadStore {
  return Object.freeze({
    async loadWorkspace(
      input: Parameters<StrategyReadStore["loadWorkspace"]>[0],
    ) {
      try {
        const actorMemberId = uuid(input.actorMemberId);
        const actorAuthUserId = uuid(input.actorAuthUserId);
        const roleId = uuid(input.roleId);
        if (
          actorMemberId === null ||
          actorAuthUserId === null ||
          roleId === null
        ) {
          throw new Error("Invalid Strategy workspace input.");
        }
        const rows = await execute`
          select loaded.outcome, loaded.workspace_json as "workspaceJson"
          from private.load_role_strategy_workspace(
            ${actorMemberId}::pg_catalog.uuid,
            ${actorAuthUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid
          ) as loaded
        `;
        return mapWorkspace(rows, roleId);
      } catch {
        throw createError();
      }
    },
  });
}
