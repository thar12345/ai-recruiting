import { createHash } from "node:crypto";

import {
  checksumStrategyCrustCapabilityContextV1,
  parseStrategyCrustCapabilityContextV1,
  strategyAgentBusinessDataEnvelope,
  strategyAgentErrorCodes,
  strategyAgentErrorIsRetryable,
  strategyGenerationMappingContractId,
  strategyPromptTemplateIsLoadable,
  type ClaimStrategyAgentTurnResult,
  type CompleteStrategyAgentTurnCommand,
  type CompleteStrategyAgentTurnResult,
  type ConfirmStrategyChangeProposalCommand,
  type ConfirmStrategyChangeProposalPortResult,
  type ExactStrategyAgentInput,
  type LoadStrategyAgentInputResult,
  type LoadStrategyConversationQuery,
  type RegisterStrategyWorkflowResult,
  type RejectStrategyChangeProposalCommand,
  type RejectStrategyChangeProposalPortResult,
  type RetryStrategyAgentTurnCommand,
  type RetryStrategyAgentTurnPortResult,
  type StrategyAgentCommandStore,
  type StrategyAgentProposalCommandStore,
  type StrategyAgentStore,
  type StrategyChangeProposalSnapshot,
  type StrategyConversationMessageSnapshot,
  type StrategyConversationPortResult,
  type StrategyConversationReadStore,
  type StrategyConversationSnapshot,
  type SubmitStrategyAgentMessagePortResult,
} from "@provena/application";
import {
  canonicalStrategyAgentHistoryJson,
  canonicalStrategyContentJson,
  canonicalStrategyContentJsonV2,
  canonicalStrategyContentJsonV3,
  canonicalStrategyGroundingJson,
  canonicalStrategyJson,
  checksumStrategyAgentBusinessDataEnvelope,
  companyBrainSections,
  measureStrategyAgentInput,
  normalizeStrategyAgentHistoryManifestV1,
  normalizeStrategyAgentMemberMessage,
  normalizeStrategyContentV1,
  normalizeStrategyContentV2,
  normalizeStrategyContentV3,
  normalizeStrategyCriteriaV1,
  normalizeStrategyFiltersV1,
  normalizeStrategyFiltersV2,
  normalizeStrategyFiltersV3,
  normalizeStrategyGroundingManifestV1,
  normalizeStrategyGroundingManifestV2,
  normalizeStrategyGroundingManifestV3,
  roleBrainSections,
  strategyContentBlocks,
  type CompanyBrainCoverage,
  type CompanyBrainSection,
  type RoleBrainCoverage,
  type RoleBrainSection,
  type StrategyContentBlock,
  type StrategyFiltersV1,
} from "@provena/domain";

export type StrategyAgentQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

type ErrorFactory = () => Error;

export type StrategyAgentRepository = StrategyAgentCommandStore &
  StrategyAgentProposalCommandStore &
  StrategyAgentStore &
  StrategyConversationReadStore;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const checksumPattern = /^[0-9a-f]{64}$/u;
const datePattern = /^\d{4}-\d{2}-\d{2}$/u;
const strategyCrustdataMappingContractIdV2 =
  "crust-person-search-2025-11-01.strategy-filters-v2" as const;
const strategyCrustdataMappingContractIdV3 =
  "crust-person-search-2025-11-01.strategy-filters-v3" as const;
const safeCodePattern = /^[a-z0-9][a-z0-9_]{0,63}$/u;
const sourceAliasPattern = /^(?:company|role)_source_\d{3}$/u;
const disallowedTextPattern = /[\p{Cc}\p{Cs}]/u;
const maximumPersistedTokenCount = 100_000_000;
const maximumPostgresInteger = 2_147_483_647;
const agentErrorCodeSet = new Set<string>(strategyAgentErrorCodes);
const workStatuses = new Set([
  "cancelled",
  "dead_lettered",
  "failed",
  "pending",
  "processing",
  "succeeded",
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

function exactRows(
  value: unknown,
  keys: readonly string[],
): readonly Record<string, unknown>[] | null {
  if (!Array.isArray(value)) return null;
  const rows: Record<string, unknown>[] = [];
  for (const row of value) {
    if (!isRecord(row) || !exactKeys(row, keys)) return null;
    rows.push(row);
  }
  return rows;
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

function boundedText(value: unknown, maximum: number): string | null {
  return typeof value === "string" &&
    value.trim() === value &&
    value.normalize("NFC") === value &&
    [...value].length >= 1 &&
    [...value].length <= maximum
    ? value
    : null;
}

function nullableSafeCode(value: unknown): string | null | undefined {
  return value === null
    ? null
    : typeof value === "string" && safeCodePattern.test(value)
      ? value
      : undefined;
}

function date(value: unknown): Date | null {
  const result =
    value instanceof Date ? new Date(value.getTime()) : new Date(0);
  if (!(value instanceof Date)) {
    if (typeof value !== "string") return null;
    result.setTime(Date.parse(value));
  }
  return Number.isNaN(result.getTime()) ? null : result;
}

function nullableDate(value: unknown): Date | null | undefined {
  return value === null ? null : (date(value) ?? undefined);
}

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function validMetadata(command: {
  readonly aiRunId: string;
  readonly claimToken: string;
  readonly inputTokenCount: number;
  readonly jobId: string;
  readonly outputTokenCount: number;
  readonly providerResponseId: string | null;
  readonly usageMeasurementStatus: "reported" | "unknown";
}): boolean {
  return (
    uuid(command.jobId) !== null &&
    uuid(command.aiRunId) !== null &&
    uuid(command.claimToken) !== null &&
    Number.isSafeInteger(command.inputTokenCount) &&
    command.inputTokenCount >= 0 &&
    command.inputTokenCount <= maximumPersistedTokenCount &&
    Number.isSafeInteger(command.outputTokenCount) &&
    command.outputTokenCount >= 0 &&
    command.outputTokenCount <= maximumPersistedTokenCount &&
    command.inputTokenCount + command.outputTokenCount <=
      maximumPostgresInteger &&
    (command.usageMeasurementStatus === "reported" ||
      (command.usageMeasurementStatus === "unknown" &&
        command.inputTokenCount === 0 &&
        command.outputTokenCount === 0)) &&
    (command.providerResponseId === null ||
      boundedText(command.providerResponseId, 255) !== null)
  );
}

const registrationKeys = ["jobStatus", "outcome", "versionId"] as const;

function mapRegistration(value: unknown): RegisterStrategyWorkflowResult {
  const rows = exactRows(value, registrationKeys);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid Strategy workflow registration result.");
  }
  const row = rows[0]!;
  if (
    row.outcome !== "already_terminal" &&
    row.outcome !== "duplicate_delivery" &&
    row.outcome !== "not_found" &&
    row.outcome !== "registered" &&
    row.outcome !== "replayed"
  ) {
    throw new Error("Invalid Strategy workflow registration result.");
  }
  const versionId = nullableUuid(row.versionId);
  if (
    versionId === undefined ||
    (row.jobStatus !== null &&
      (typeof row.jobStatus !== "string" ||
        !workStatuses.has(row.jobStatus))) ||
    (row.outcome === "not_found" &&
      (row.jobStatus !== null || versionId !== null)) ||
    ((row.outcome === "duplicate_delivery" ||
      row.outcome === "registered" ||
      row.outcome === "replayed") &&
      ((row.jobStatus !== "pending" && row.jobStatus !== "processing") ||
        versionId !== null)) ||
    (row.outcome === "already_terminal" &&
      ((row.jobStatus !== "cancelled" &&
        row.jobStatus !== "dead_lettered" &&
        row.jobStatus !== "failed" &&
        row.jobStatus !== "succeeded") ||
        (row.jobStatus !== "succeeded" && versionId !== null)))
  ) {
    throw new Error("Invalid Strategy workflow registration result.");
  }
  return Object.freeze({
    jobStatus: row.jobStatus as RegisterStrategyWorkflowResult["jobStatus"],
    outcome: row.outcome,
    versionId,
  });
}

const commandKeys = [
  "attemptNumber",
  "companyId",
  "conversationId",
  "correlationId",
  "jobId",
  "memberMessageId",
  "outboxEventId",
  "outcome",
  "replayed",
  "roleId",
  "strategyId",
] as const;

const submitFailureOutcomes = new Set([
  "actor_forbidden",
  "already_active",
  "conversation_conflict",
  "idempotency_conflict",
  "input_too_large",
  "invalid_request",
  "prompt_unavailable",
  "rate_limited",
  "role_not_found",
  "stale",
  "strategy_unavailable",
]);

const retryFailureOutcomes = new Set([
  "actor_forbidden",
  "already_active",
  "history_integrity_failed",
  "idempotency_conflict",
  "input_too_large",
  "invalid_request",
  "prompt_unavailable",
  "rate_limited",
  "retry_unavailable",
  "role_not_found",
  "stale",
]);

function mapCommandResult(
  value: unknown,
  expected: Readonly<{ correlationId: string; roleId: string }>,
  failureOutcomes: ReadonlySet<string>,
): SubmitStrategyAgentMessagePortResult | RetryStrategyAgentTurnPortResult {
  const rows = exactRows(value, commandKeys);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid Strategy agent command result.");
  }
  const row = rows[0]!;
  if (row.outcome === "created" || row.outcome === "replayed") {
    const attemptNumber = integer(row.attemptNumber, 1, 3);
    const companyId = uuid(row.companyId);
    const conversationId = uuid(row.conversationId);
    const correlationId = uuid(row.correlationId);
    const jobId = uuid(row.jobId);
    const memberMessageId = uuid(row.memberMessageId);
    const outboxEventId = uuid(row.outboxEventId);
    const roleId = uuid(row.roleId);
    const strategyId = uuid(row.strategyId);
    if (
      attemptNumber === null ||
      companyId === null ||
      conversationId === null ||
      correlationId === null ||
      jobId === null ||
      memberMessageId === null ||
      outboxEventId === null ||
      roleId !== expected.roleId ||
      strategyId === null ||
      row.replayed !== (row.outcome === "replayed") ||
      (row.outcome === "created" && correlationId !== expected.correlationId)
    ) {
      throw new Error("Invalid Strategy agent command result.");
    }
    return Object.freeze({
      attemptNumber,
      companyId,
      conversationId,
      correlationId,
      jobId,
      memberMessageId,
      outcome: row.outcome,
      outboxEventId,
      replayed: row.replayed,
      roleId,
      strategyId,
    });
  }
  if (
    typeof row.outcome !== "string" ||
    !failureOutcomes.has(row.outcome) ||
    row.attemptNumber !== null ||
    row.companyId !== null ||
    row.conversationId !== null ||
    row.correlationId !== null ||
    row.jobId !== null ||
    row.memberMessageId !== null ||
    row.outboxEventId !== null ||
    row.replayed !== false ||
    row.roleId !== null ||
    row.strategyId !== null
  ) {
    throw new Error("Invalid Strategy agent command result.");
  }
  return Object.freeze({
    attemptNumber: null,
    companyId: null,
    conversationId: null,
    correlationId: null,
    jobId: null,
    memberMessageId: null,
    outcome: row.outcome,
    outboxEventId: null,
    replayed: false,
    roleId: null,
    strategyId: null,
  }) as SubmitStrategyAgentMessagePortResult | RetryStrategyAgentTurnPortResult;
}

function exactCommandBase(command: {
  readonly actorAuthUserId: string;
  readonly actorMemberId: string;
  readonly correlationId: string;
  readonly expectedCompanyBrainVersionId: string;
  readonly expectedContentChecksum: string;
  readonly expectedCurrentVersionId: string;
  readonly expectedRoleBrainVersionId: string;
  readonly expectedRootLockVersion: number;
  readonly idempotencyKey: string;
  readonly roleId: string;
}) {
  const actorAuthUserId = uuid(command.actorAuthUserId);
  const actorMemberId = uuid(command.actorMemberId);
  const correlationId = uuid(command.correlationId);
  const expectedCompanyBrainVersionId = uuid(
    command.expectedCompanyBrainVersionId,
  );
  const expectedCurrentVersionId = uuid(command.expectedCurrentVersionId);
  const expectedRoleBrainVersionId = uuid(command.expectedRoleBrainVersionId);
  const idempotencyKey = uuid(command.idempotencyKey);
  const roleId = uuid(command.roleId);
  if (
    actorAuthUserId === null ||
    actorMemberId === null ||
    correlationId === null ||
    expectedCompanyBrainVersionId === null ||
    !checksumPattern.test(command.expectedContentChecksum) ||
    expectedCurrentVersionId === null ||
    expectedRoleBrainVersionId === null ||
    !Number.isSafeInteger(command.expectedRootLockVersion) ||
    command.expectedRootLockVersion < 0 ||
    idempotencyKey === null ||
    roleId === null
  ) {
    return null;
  }
  return Object.freeze({
    actorAuthUserId,
    actorMemberId,
    correlationId,
    expectedCompanyBrainVersionId,
    expectedContentChecksum: command.expectedContentChecksum,
    expectedCurrentVersionId,
    expectedRoleBrainVersionId,
    expectedRootLockVersion: command.expectedRootLockVersion,
    idempotencyKey,
    roleId,
  });
}

const rejectKeys = [
  "outcome",
  "proposalId",
  "proposalStatus",
  "replayed",
  "strategyId",
] as const;

function mapReject(
  value: unknown,
  expectedProposalId: string,
): RejectStrategyChangeProposalPortResult {
  const rows = exactRows(value, rejectKeys);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid Strategy proposal rejection result.");
  }
  const row = rows[0]!;
  if (row.outcome === "rejected" || row.outcome === "replayed") {
    const proposalId = uuid(row.proposalId);
    const strategyId = uuid(row.strategyId);
    if (
      proposalId !== expectedProposalId ||
      strategyId === null ||
      row.proposalStatus !== "rejected" ||
      row.replayed !== (row.outcome === "replayed")
    ) {
      throw new Error("Invalid Strategy proposal rejection result.");
    }
    return Object.freeze({
      outcome: row.outcome,
      proposalId,
      proposalStatus: "rejected" as const,
      replayed: row.replayed,
      strategyId,
    });
  }
  if (
    row.outcome !== "actor_forbidden" &&
    row.outcome !== "already_terminal" &&
    row.outcome !== "idempotency_conflict" &&
    row.outcome !== "invalid_request" &&
    row.outcome !== "proposal_not_found" &&
    row.outcome !== "role_not_found"
  ) {
    throw new Error("Invalid Strategy proposal rejection result.");
  }
  if (
    row.proposalId !== null ||
    row.proposalStatus !== null ||
    row.replayed !== false ||
    row.strategyId !== null
  ) {
    throw new Error("Invalid Strategy proposal rejection result.");
  }
  return Object.freeze({ outcome: row.outcome });
}

const confirmKeys = [
  "contentChecksum",
  "feedbackEventId",
  "groundingChecksum",
  "outcome",
  "proposalId",
  "proposalStatus",
  "replayed",
  "strategyId",
  "strategyRootLockVersion",
  "strategyVersionId",
  "strategyVersionNumber",
] as const;

function mapConfirm(
  value: unknown,
  expectedProposalId: string,
): ConfirmStrategyChangeProposalPortResult {
  const rows = exactRows(value, confirmKeys);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid Strategy proposal confirmation result.");
  }
  const row = rows[0]!;
  if (
    row.outcome === "confirmed" ||
    row.outcome === "no_change" ||
    row.outcome === "replayed" ||
    row.outcome === "stale"
  ) {
    const proposalId = uuid(row.proposalId);
    const strategyId = uuid(row.strategyId);
    if (
      proposalId !== expectedProposalId ||
      strategyId === null ||
      row.replayed !== (row.outcome === "replayed")
    ) {
      throw new Error("Invalid Strategy proposal confirmation result.");
    }
    if (row.proposalStatus === "confirmed") {
      const contentChecksum =
        typeof row.contentChecksum === "string" &&
        checksumPattern.test(row.contentChecksum)
          ? row.contentChecksum
          : null;
      const feedbackEventId = uuid(row.feedbackEventId);
      const groundingChecksum =
        typeof row.groundingChecksum === "string" &&
        checksumPattern.test(row.groundingChecksum)
          ? row.groundingChecksum
          : null;
      const strategyRootLockVersion = integer(
        row.strategyRootLockVersion,
        1,
        Number.MAX_SAFE_INTEGER,
      );
      const strategyVersionId = uuid(row.strategyVersionId);
      const strategyVersionNumber = integer(
        row.strategyVersionNumber,
        1,
        Number.MAX_SAFE_INTEGER,
      );
      if (
        (row.outcome !== "confirmed" && row.outcome !== "replayed") ||
        contentChecksum === null ||
        feedbackEventId === null ||
        groundingChecksum === null ||
        strategyRootLockVersion === null ||
        strategyVersionId === null ||
        strategyVersionNumber === null
      ) {
        throw new Error("Invalid Strategy proposal confirmation result.");
      }
      return Object.freeze({
        contentChecksum,
        feedbackEventId,
        groundingChecksum,
        outcome: row.outcome,
        proposalId,
        proposalStatus: "confirmed" as const,
        replayed: row.replayed,
        strategyId,
        strategyRootLockVersion,
        strategyVersionId,
        strategyVersionNumber,
      });
    }
    if (
      (row.proposalStatus !== "no_change" && row.proposalStatus !== "stale") ||
      (row.outcome !== row.proposalStatus && row.outcome !== "replayed") ||
      row.contentChecksum !== null ||
      row.feedbackEventId !== null ||
      row.groundingChecksum !== null ||
      row.strategyRootLockVersion !== null ||
      row.strategyVersionId !== null ||
      row.strategyVersionNumber !== null
    ) {
      throw new Error("Invalid Strategy proposal confirmation result.");
    }
    return Object.freeze({
      contentChecksum: null,
      feedbackEventId: null,
      groundingChecksum: null,
      outcome: row.outcome,
      proposalId,
      proposalStatus: row.proposalStatus,
      replayed: row.replayed,
      strategyId,
      strategyRootLockVersion: null,
      strategyVersionId: null,
      strategyVersionNumber: null,
    });
  }
  if (
    row.outcome !== "actor_forbidden" &&
    row.outcome !== "already_terminal" &&
    row.outcome !== "idempotency_conflict" &&
    row.outcome !== "invalid_content" &&
    row.outcome !== "invalid_request" &&
    row.outcome !== "proposal_not_found" &&
    row.outcome !== "role_not_found" &&
    row.outcome !== "warning_acknowledgement_required"
  ) {
    throw new Error("Invalid Strategy proposal confirmation result.");
  }
  if (
    row.contentChecksum !== null ||
    row.feedbackEventId !== null ||
    row.groundingChecksum !== null ||
    row.proposalId !== null ||
    row.proposalStatus !== null ||
    row.replayed !== false ||
    row.strategyId !== null ||
    row.strategyRootLockVersion !== null ||
    row.strategyVersionId !== null ||
    row.strategyVersionNumber !== null
  ) {
    throw new Error("Invalid Strategy proposal confirmation result.");
  }
  return Object.freeze({ outcome: row.outcome });
}

function canonicalProposalCommand(
  command: RejectStrategyChangeProposalCommand,
) {
  const actorAuthUserId = uuid(command.actorAuthUserId);
  const actorMemberId = uuid(command.actorMemberId);
  const correlationId = uuid(command.correlationId);
  const idempotencyKey = uuid(command.idempotencyKey);
  const proposalId = uuid(command.proposalId);
  const roleId = uuid(command.roleId);
  if (
    actorAuthUserId === null ||
    actorMemberId === null ||
    correlationId === null ||
    idempotencyKey === null ||
    !checksumPattern.test(command.proposalChecksum) ||
    proposalId === null ||
    roleId === null
  ) {
    return null;
  }
  return Object.freeze({
    actorAuthUserId,
    actorMemberId,
    correlationId,
    idempotencyKey,
    proposalChecksum: command.proposalChecksum,
    proposalId,
    roleId,
  });
}

function mapMessageSources(value: unknown) {
  if (!Array.isArray(value) || value.length > 200) return null;
  const sources: StrategyConversationMessageSnapshot["sources"][number][] = [];
  let previousClaimKey: string | undefined;
  const nextOrdinal = new Map<string, number>();
  for (const raw of value) {
    if (
      !isRecord(raw) ||
      !exactKeys(raw, [
        "claimKey",
        "contentChecksum",
        "sourceKey",
        "sourceKind",
        "sourceOrdinal",
      ]) ||
      typeof raw.claimKey !== "string" ||
      !safeCodePattern.test(raw.claimKey) ||
      typeof raw.contentChecksum !== "string" ||
      !checksumPattern.test(raw.contentChecksum) ||
      boundedText(raw.sourceKey, 200) === null ||
      (raw.sourceKind !== "company_brain_item" &&
        raw.sourceKind !== "member_message" &&
        raw.sourceKind !== "role_brain_item" &&
        raw.sourceKind !== "strategy_item")
    ) {
      return null;
    }
    const sourceOrdinal = integer(raw.sourceOrdinal, 0, 99);
    const expectedOrdinal = nextOrdinal.get(raw.claimKey) ?? 0;
    if (
      sourceOrdinal === null ||
      sourceOrdinal !== expectedOrdinal ||
      (previousClaimKey !== undefined &&
        Buffer.compare(
          Buffer.from(previousClaimKey, "utf8"),
          Buffer.from(raw.claimKey, "utf8"),
        ) > 0)
    ) {
      return null;
    }
    nextOrdinal.set(raw.claimKey, expectedOrdinal + 1);
    previousClaimKey = raw.claimKey;
    sources.push(
      Object.freeze({
        claimKey: raw.claimKey,
        contentChecksum: raw.contentChecksum,
        sourceKey: raw.sourceKey as string,
        sourceKind: raw.sourceKind,
        sourceOrdinal,
      }),
    );
  }
  return Object.freeze(sources);
}

function canonicalChangedBlocks(
  value: unknown,
): readonly StrategyContentBlock[] | null {
  if (
    !Array.isArray(value) ||
    value.length < 1 ||
    value.length > strategyContentBlocks.length ||
    value.some(
      (block, index) =>
        block !==
        strategyContentBlocks.filter((candidate) => value.includes(candidate))[
          index
        ],
    )
  ) {
    return null;
  }
  return Object.freeze(value as StrategyContentBlock[]);
}

function criteriaValidationFilters(value: unknown): StrategyFiltersV1 {
  const referencedIds = new Set<string>();
  if (isRecord(value) && Array.isArray(value.items)) {
    for (const item of value.items) {
      if (isRecord(item) && Array.isArray(item.hardConstraintFilterIds)) {
        for (const id of item.hardConstraintFilterIds) {
          if (typeof id === "string") referencedIds.add(id);
        }
      }
    }
  }
  let anchorId = "strategy_agent_repository_anchor";
  while (referencedIds.has(anchorId)) anchorId += "_next";
  const leaf = (id: string) =>
    Object.freeze({
      field: "skill" as const,
      id,
      kind: "text" as const,
      match: "phrase" as const,
      polarity: "include" as const,
      value: "repository validation anchor",
    });
  return Object.freeze({
    hardConstraints: Object.freeze([...referencedIds].map(leaf)),
    root: Object.freeze({
      children: Object.freeze([leaf(anchorId)]),
      id: `${anchorId}_root`,
      kind: "all" as const,
    }),
    schemaVersion: 1 as const,
  });
}

function normalizeProposalFilters(value: unknown) {
  if (isRecord(value) && value.schemaVersion === 3) {
    return normalizeStrategyFiltersV3(value);
  }
  return isRecord(value) && value.schemaVersion === 2
    ? normalizeStrategyFiltersV2(value)
    : normalizeStrategyFiltersV1(value);
}

function mapProposal(value: unknown): StrategyChangeProposalSnapshot | null {
  if (value === null) return null;
  if (
    !isRecord(value) ||
    !exactKeys(value, [
      "appliedStrategyVersionId",
      "appliedStrategyVersionNumber",
      "baseCriteria",
      "baseFilters",
      "baseStrategyVersionId",
      "baseVersionNumber",
      "changedBlocks",
      "criteria",
      "derivedStale",
      "diffChecksum",
      "filters",
      "id",
      "originatingMemberMessage",
      "originatingMemberMessageId",
      "persistedStatus",
      "proposalChecksum",
      "readableDiff",
      "requiresWarningAcknowledgement",
      "resolutionCode",
      "resolvedAt",
      "status",
    ])
  ) {
    throw new Error("Invalid Strategy conversation proposal.");
  }
  const id = uuid(value.id);
  const baseStrategyVersionId = uuid(value.baseStrategyVersionId);
  const baseVersionNumber = integer(
    value.baseVersionNumber,
    1,
    Number.MAX_SAFE_INTEGER,
  );
  const originatingMemberMessageId = uuid(value.originatingMemberMessageId);
  const originatingMemberMessage = normalizeStrategyAgentMemberMessage(
    value.originatingMemberMessage,
  );
  const changedBlocks = canonicalChangedBlocks(value.changedBlocks);
  const baseFilters =
    value.baseFilters === null
      ? null
      : normalizeProposalFilters(value.baseFilters);
  const baseCriteria =
    value.baseCriteria === null
      ? null
      : normalizeStrategyCriteriaV1(
          value.baseCriteria,
          baseFilters !== null && baseFilters.ok
            ? baseFilters.value
            : criteriaValidationFilters(value.baseCriteria),
        );
  const filters =
    value.filters === null ? null : normalizeProposalFilters(value.filters);
  const criteria =
    value.criteria === null
      ? null
      : normalizeStrategyCriteriaV1(
          value.criteria,
          filters !== null && filters.ok
            ? filters.value
            : criteriaValidationFilters(value.criteria),
        );
  const appliedStrategyVersionId = nullableUuid(value.appliedStrategyVersionId);
  const appliedStrategyVersionNumber =
    value.appliedStrategyVersionNumber === null
      ? null
      : integer(value.appliedStrategyVersionNumber, 1, Number.MAX_SAFE_INTEGER);
  const resolvedAt = nullableDate(value.resolvedAt);
  if (
    id === null ||
    baseStrategyVersionId === null ||
    baseVersionNumber === null ||
    originatingMemberMessageId === null ||
    originatingMemberMessage === null ||
    originatingMemberMessage !== value.originatingMemberMessage ||
    changedBlocks === null ||
    (baseFilters !== null && !baseFilters.ok) ||
    (baseCriteria !== null && !baseCriteria.ok) ||
    changedBlocks.includes("filters") !== (value.baseFilters !== null) ||
    changedBlocks.includes("criteria") !== (value.baseCriteria !== null) ||
    (filters !== null && !filters.ok) ||
    (baseFilters !== null &&
      filters !== null &&
      baseFilters.ok &&
      filters.ok &&
      baseFilters.value.schemaVersion !== filters.value.schemaVersion) ||
    (criteria !== null && !criteria.ok) ||
    changedBlocks.includes("filters") !== (value.filters !== null) ||
    changedBlocks.includes("criteria") !== (value.criteria !== null) ||
    typeof value.diffChecksum !== "string" ||
    !checksumPattern.test(value.diffChecksum) ||
    typeof value.proposalChecksum !== "string" ||
    !checksumPattern.test(value.proposalChecksum) ||
    typeof value.requiresWarningAcknowledgement !== "boolean" ||
    typeof value.derivedStale !== "boolean" ||
    appliedStrategyVersionId === undefined ||
    (value.appliedStrategyVersionNumber !== null &&
      appliedStrategyVersionNumber === null) ||
    (appliedStrategyVersionId === null) !==
      (appliedStrategyVersionNumber === null) ||
    resolvedAt === undefined ||
    !isRecord(value.readableDiff) ||
    !exactKeys(value.readableDiff, ["changedBlocks", "schemaVersion"]) ||
    value.readableDiff.schemaVersion !== 1 ||
    canonicalStrategyJson(value.readableDiff.changedBlocks) !==
      canonicalStrategyJson(changedBlocks) ||
    sha256(canonicalStrategyJson(value.readableDiff)) !== value.diffChecksum
  ) {
    throw new Error("Invalid Strategy conversation proposal.");
  }
  const persistedStatuses = new Set([
    "confirmed",
    "no_change",
    "pending",
    "rejected",
    "stale",
  ]);
  const validResolution =
    (value.derivedStale &&
      value.persistedStatus === "pending" &&
      value.status === "stale" &&
      (value.resolutionCode === "base_stale" ||
        value.resolutionCode === "upstream_stale") &&
      resolvedAt === null &&
      appliedStrategyVersionId === null) ||
    (!value.derivedStale &&
      value.persistedStatus === value.status &&
      ((value.status === "pending" &&
        value.resolutionCode === null &&
        resolvedAt === null &&
        appliedStrategyVersionId === null) ||
        (value.status === "confirmed" &&
          value.resolutionCode === "member_confirmed" &&
          resolvedAt !== null &&
          appliedStrategyVersionId !== null) ||
        (value.status === "rejected" &&
          value.resolutionCode === "member_rejected" &&
          resolvedAt !== null &&
          appliedStrategyVersionId === null) ||
        (value.status === "stale" &&
          (value.resolutionCode === "base_stale" ||
            value.resolutionCode === "upstream_stale") &&
          resolvedAt !== null &&
          appliedStrategyVersionId === null) ||
        (value.status === "no_change" &&
          value.resolutionCode === "normalized_no_change" &&
          resolvedAt !== null &&
          appliedStrategyVersionId === null)));
  if (
    typeof value.persistedStatus !== "string" ||
    !persistedStatuses.has(value.persistedStatus) ||
    !validResolution
  ) {
    throw new Error("Invalid Strategy conversation proposal.");
  }
  return Object.freeze({
    appliedStrategyVersionId,
    appliedStrategyVersionNumber,
    baseCriteria: baseCriteria === null ? null : baseCriteria.value,
    baseFilters: baseFilters === null ? null : baseFilters.value,
    baseStrategyVersionId,
    baseVersionNumber,
    changedBlocks,
    criteria: criteria === null ? null : criteria.value,
    derivedStale: value.derivedStale,
    diffChecksum: value.diffChecksum,
    filters: filters === null ? null : filters.value,
    id,
    originatingMemberMessage,
    originatingMemberMessageId,
    persistedStatus:
      value.persistedStatus as StrategyChangeProposalSnapshot["persistedStatus"],
    proposalChecksum: value.proposalChecksum,
    readableDiff: Object.freeze({
      changedBlocks,
      schemaVersion: 1 as const,
    }),
    requiresWarningAcknowledgement: value.requiresWarningAcknowledgement,
    resolutionCode:
      value.resolutionCode as StrategyChangeProposalSnapshot["resolutionCode"],
    resolvedAt,
    status: value.status as StrategyChangeProposalSnapshot["status"],
  });
}

function mapTurn(value: unknown): StrategyConversationMessageSnapshot["turn"] {
  if (value === null) return null;
  if (
    !isRecord(value) ||
    !exactKeys(value, [
      "attemptNumber",
      "errorCode",
      "executionAttemptCount",
      "jobId",
      "retryEligible",
      "status",
    ])
  ) {
    throw new Error("Invalid Strategy conversation turn.");
  }
  const jobId = uuid(value.jobId);
  const attemptNumber = integer(value.attemptNumber, 1, 3);
  const executionAttemptCount = integer(value.executionAttemptCount, 0, 6);
  const errorCode = nullableSafeCode(value.errorCode);
  if (
    jobId === null ||
    attemptNumber === null ||
    executionAttemptCount === null ||
    errorCode === undefined ||
    typeof value.retryEligible !== "boolean" ||
    typeof value.status !== "string" ||
    !workStatuses.has(value.status) ||
    (value.status === "processing" && executionAttemptCount < 1) ||
    (value.status === "succeeded" && errorCode !== null) ||
    ((value.status === "cancelled" ||
      value.status === "dead_lettered" ||
      value.status === "failed") &&
      errorCode === null) ||
    (value.retryEligible &&
      value.status !== "failed" &&
      value.status !== "dead_lettered" &&
      !(value.status === "cancelled" && errorCode === "requester_revoked")) ||
    (value.retryEligible && attemptNumber >= 3)
  ) {
    throw new Error("Invalid Strategy conversation turn.");
  }
  return Object.freeze({
    attemptNumber,
    errorCode,
    executionAttemptCount,
    jobId,
    retryEligible: value.retryEligible,
    status: value.status as NonNullable<
      StrategyConversationMessageSnapshot["turn"]
    >["status"],
  });
}

function mapMessage(value: unknown): StrategyConversationMessageSnapshot {
  if (
    !isRecord(value) ||
    !exactKeys(value, [
      "assistantKind",
      "content",
      "createdAt",
      "id",
      "memberId",
      "messageRole",
      "proposal",
      "refusalTopic",
      "sequenceNumber",
      "sources",
      "turn",
      "warningCode",
    ])
  ) {
    throw new Error("Invalid Strategy conversation message.");
  }
  const id = uuid(value.id);
  const memberId = nullableUuid(value.memberId);
  const createdAt = date(value.createdAt);
  const sequenceNumber = integer(
    value.sequenceNumber,
    1,
    Number.MAX_SAFE_INTEGER,
  );
  const sources = mapMessageSources(value.sources);
  const turn = mapTurn(value.turn);
  const proposal = mapProposal(value.proposal);
  if (
    id === null ||
    memberId === undefined ||
    createdAt === null ||
    sequenceNumber === null ||
    sources === null ||
    (value.messageRole !== "member" && value.messageRole !== "assistant")
  ) {
    throw new Error("Invalid Strategy conversation message.");
  }
  if (value.messageRole === "member") {
    const content = normalizeStrategyAgentMemberMessage(value.content);
    if (
      content === null ||
      content !== value.content ||
      memberId === null ||
      value.assistantKind !== null ||
      value.refusalTopic !== null ||
      value.warningCode !== null ||
      sources.length !== 0 ||
      turn === null ||
      proposal !== null
    ) {
      throw new Error("Invalid Strategy conversation Member message.");
    }
    return Object.freeze({
      assistantKind: null,
      content,
      createdAt,
      id,
      memberId,
      messageRole: "member" as const,
      proposal: null,
      refusalTopic: null,
      sequenceNumber,
      sources,
      turn,
      warningCode: null,
    });
  }
  const content = boundedText(value.content, 4_000);
  const assistantKind = value.assistantKind;
  const validAssistantKind =
    assistantKind === "grounded_explanation" ||
    assistantKind === "out_of_scope_refusal" ||
    assistantKind === "proposed_change" ||
    assistantKind === "pushback_warning";
  const validRefusalTopic =
    value.refusalTopic === "candidate_or_sourcing_execution" ||
    value.refusalTopic === "feedback_corpus_analysis" ||
    value.refusalTopic === "outreach_or_messaging" ||
    value.refusalTopic === "pipeline_performance" ||
    value.refusalTopic === "rejection_diagnosis" ||
    value.refusalTopic === "unrelated";
  if (
    content === null ||
    disallowedTextPattern.test(content) ||
    memberId !== null ||
    !validAssistantKind ||
    turn !== null ||
    (assistantKind === "out_of_scope_refusal") !== validRefusalTopic ||
    (assistantKind === "pushback_warning") !==
      (value.warningCode === "brain_contradiction") ||
    (assistantKind === "out_of_scope_refusal"
      ? sources.length !== 0 || proposal !== null
      : sources.length === 0) ||
    (assistantKind === "proposed_change" && proposal === null) ||
    (proposal !== null &&
      assistantKind !== "proposed_change" &&
      assistantKind !== "pushback_warning")
  ) {
    throw new Error("Invalid Strategy conversation assistant message.");
  }
  const refusalTopic = validRefusalTopic
    ? (value.refusalTopic as StrategyConversationMessageSnapshot["refusalTopic"])
    : null;
  return Object.freeze({
    assistantKind,
    content,
    createdAt,
    id,
    memberId: null,
    messageRole: "assistant" as const,
    proposal,
    refusalTopic,
    sequenceNumber,
    sources,
    turn: null,
    warningCode:
      assistantKind === "pushback_warning" ? "brain_contradiction" : null,
  });
}

function mapConversation(
  value: unknown,
  expectedRoleId: string,
  outcome: "not_started" | "ready",
): StrategyConversationSnapshot {
  if (
    !isRecord(value) ||
    !exactKeys(value, [
      "companyId",
      "conversationId",
      "messages",
      "nextCursor",
      "promptAvailable",
      "roleId",
      "schemaVersion",
      "strategyId",
    ]) ||
    value.schemaVersion !== 1 ||
    !Array.isArray(value.messages) ||
    value.messages.length > 50
  ) {
    throw new Error("Invalid Strategy conversation snapshot.");
  }
  const companyId = uuid(value.companyId);
  const roleId = uuid(value.roleId);
  const strategyId = uuid(value.strategyId);
  const conversationId = nullableUuid(value.conversationId);
  const messages = value.messages.map(mapMessage);
  let previousSequence = 0;
  const messageIds = new Set<string>();
  for (const message of messages) {
    if (
      message.sequenceNumber <= previousSequence ||
      messageIds.has(message.id)
    ) {
      throw new Error("Invalid Strategy conversation message order.");
    }
    previousSequence = message.sequenceNumber;
    messageIds.add(message.id);
  }
  const nextCursor = (() => {
    if (value.nextCursor === null) return null;
    if (
      !isRecord(value.nextCursor) ||
      !exactKeys(value.nextCursor, ["id", "sequenceNumber"])
    ) {
      return undefined;
    }
    const id = uuid(value.nextCursor.id);
    const sequenceNumber = integer(
      value.nextCursor.sequenceNumber,
      1,
      Number.MAX_SAFE_INTEGER,
    );
    return id === null || sequenceNumber === null
      ? undefined
      : Object.freeze({ id, sequenceNumber });
  })();
  if (
    companyId === null ||
    roleId !== expectedRoleId ||
    strategyId === null ||
    conversationId === undefined ||
    nextCursor === undefined ||
    typeof value.promptAvailable !== "boolean" ||
    (outcome === "not_started" &&
      (conversationId !== null ||
        messages.length !== 0 ||
        nextCursor !== null)) ||
    (outcome === "ready" && conversationId === null)
  ) {
    throw new Error("Invalid Strategy conversation snapshot.");
  }
  return Object.freeze({
    companyId,
    conversationId,
    messages: Object.freeze(messages),
    nextCursor,
    promptAvailable: value.promptAvailable,
    roleId,
    schemaVersion: 1 as const,
    strategyId,
  });
}

function mapConversationResult(
  value: unknown,
  expectedRoleId: string,
): StrategyConversationPortResult {
  const rows = exactRows(value, ["conversationJson", "outcome"]);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid Strategy conversation result.");
  }
  const row = rows[0]!;
  if (row.outcome === "ready" || row.outcome === "not_started") {
    return Object.freeze({
      conversation: mapConversation(
        row.conversationJson,
        expectedRoleId,
        row.outcome,
      ),
      outcome: row.outcome,
    });
  }
  if (
    (row.outcome !== "actor_forbidden" &&
      row.outcome !== "invalid_cursor" &&
      row.outcome !== "role_not_found") ||
    row.conversationJson !== null
  ) {
    throw new Error("Invalid Strategy conversation result.");
  }
  return Object.freeze({ outcome: row.outcome });
}

function coverageRecord<Section extends string, Coverage extends string>(
  value: unknown,
  sections: readonly Section[],
  coverageValues: ReadonlySet<string>,
): Readonly<Record<Section, Coverage>> | null {
  if (!isRecord(value) || !exactKeys(value, sections)) return null;
  const result = {} as Record<Section, Coverage>;
  for (const section of sections) {
    const coverage = value[section];
    if (typeof coverage !== "string" || !coverageValues.has(coverage)) {
      return null;
    }
    result[section] = coverage as Coverage;
  }
  return Object.freeze(result);
}

function coordinates(
  value: unknown,
): Readonly<{ latitude: number; longitude: number }> | null | undefined {
  if (value === null) return null;
  if (!isRecord(value) || !exactKeys(value, ["latitude", "longitude"])) {
    return undefined;
  }
  const { latitude, longitude } = value;
  if (
    typeof latitude !== "number" ||
    !Number.isFinite(latitude) ||
    latitude < -90 ||
    latitude > 90 ||
    Number(latitude.toFixed(6)) !== latitude ||
    typeof longitude !== "number" ||
    !Number.isFinite(longitude) ||
    longitude < -180 ||
    longitude > 180 ||
    Number(longitude.toFixed(6)) !== longitude
  ) {
    return undefined;
  }
  return Object.freeze({ latitude, longitude });
}

function evidenceItems<Section extends string>(
  value: unknown,
  sections: readonly Section[],
  prefix: "company" | "role",
  aliases: Set<string>,
) {
  const maximumItems = prefix === "role" ? 450 : 32;
  const maximumOrdinal = prefix === "role" ? 49 : 9;
  const maximumTextLength = prefix === "role" ? 5_000 : 1_500;
  if (!Array.isArray(value) || value.length > maximumItems) return null;
  const sectionOrder = new Map(
    sections.map((section, index) => [section, index] as const),
  );
  const ordinals = new Map<Section, number>();
  const items: {
    contentChecksum: string;
    coordinates: Readonly<{ latitude: number; longitude: number }> | null;
    ordinal: number;
    section: Section;
    sourceKey: string;
    text: string;
  }[] = [];
  let previousSection = -1;
  for (const [index, raw] of value.entries()) {
    if (
      !isRecord(raw) ||
      !exactKeys(raw, [
        "contentChecksum",
        "coordinates",
        "ordinal",
        "section",
        "sourceKey",
        "text",
      ])
    ) {
      return null;
    }
    const section =
      typeof raw.section === "string" &&
      sections.includes(raw.section as Section)
        ? (raw.section as Section)
        : null;
    const sectionMaximumOrdinal =
      prefix === "company" &&
      (section === "what_they_do" || section === "stage_and_funding")
        ? 0
        : maximumOrdinal;
    const ordinal = integer(raw.ordinal, 0, sectionMaximumOrdinal);
    const contentChecksum =
      typeof raw.contentChecksum === "string" &&
      checksumPattern.test(raw.contentChecksum)
        ? raw.contentChecksum
        : null;
    const sourceKey = boundedText(raw.sourceKey, 64);
    const itemCoordinates = coordinates(raw.coordinates);
    const text = boundedText(raw.text, maximumTextLength);
    const currentSection = section === null ? null : sectionOrder.get(section);
    if (
      section === null ||
      ordinal === null ||
      ordinal !== (ordinals.get(section) ?? 0) ||
      contentChecksum === null ||
      text === null ||
      contentChecksum !== sha256(text) ||
      sourceKey === null ||
      !sourceAliasPattern.test(sourceKey) ||
      sourceKey !== `${prefix}_source_${String(index + 1).padStart(3, "0")}` ||
      aliases.has(sourceKey) ||
      itemCoordinates === undefined ||
      typeof currentSection !== "number" ||
      currentSection < previousSection
    ) {
      return null;
    }
    previousSection = currentSection;
    ordinals.set(section, ordinal + 1);
    aliases.add(sourceKey);
    items.push(
      Object.freeze({
        contentChecksum,
        coordinates: itemCoordinates,
        ordinal,
        section,
        sourceKey,
        text,
      }),
    );
  }
  return Object.freeze(items);
}

function brain<Section extends string, Coverage extends string>(
  value: unknown,
  sections: readonly Section[],
  coverageValues: ReadonlySet<string>,
  prefix: "company" | "role",
  aliases: Set<string>,
) {
  if (
    !isRecord(value) ||
    !exactKeys(value, ["coverage", "id", "items", "versionId", "versionNumber"])
  ) {
    return null;
  }
  const id = uuid(value.id);
  const versionId = uuid(value.versionId);
  const versionNumber = integer(
    value.versionNumber,
    1,
    Number.MAX_SAFE_INTEGER,
  );
  const coverage = coverageRecord<Section, Coverage>(
    value.coverage,
    sections,
    coverageValues,
  );
  const items = evidenceItems(value.items, sections, prefix, aliases);
  if (
    id === null ||
    versionId === null ||
    versionNumber === null ||
    coverage === null ||
    items === null
  ) {
    return null;
  }
  for (const section of sections) {
    const hasItems = items.some((item) => item.section === section);
    const covered =
      prefix === "role"
        ? coverage[section] === "covered"
        : coverage[section] === "supported";
    if (hasItems !== covered) return null;
  }
  return Object.freeze({ coverage, id, items, versionId, versionNumber });
}

function identity(value: unknown, label: "name" | "title") {
  if (!isRecord(value) || !exactKeys(value, ["id", label])) return null;
  const id = uuid(value.id);
  const text = boundedText(value[label], 500);
  if (id === null || text === null) return null;
  return label === "name"
    ? Object.freeze({ id, name: text })
    : Object.freeze({ id, title: text });
}

function isoDate(value: unknown): string | null {
  if (typeof value !== "string" || !datePattern.test(value)) return null;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
    ? value
    : null;
}

async function mapSensitiveInput(
  value: unknown,
  capabilityContextValue: unknown,
  capabilityContextChecksumValue: unknown,
): Promise<ExactStrategyAgentInput> {
  if (
    !isRecord(value) ||
    !exactKeys(value, [
      "asOfDate",
      "company",
      "companyBrain",
      "conversation",
      "history",
      "prompt",
      "role",
      "roleBrain",
      "schemaVersion",
      "strategy",
    ]) ||
    !isRecord(value.prompt) ||
    !exactKeys(value.prompt, [
      "id",
      "model",
      "outputSchema",
      "schemaHash",
      "schemaVersion",
      "template",
    ]) ||
    !isRecord(value.strategy) ||
    !exactKeys(value.strategy, [
      "content",
      "contentChecksum",
      "grounding",
      "groundingChecksum",
      "id",
      "mappingContractId",
      "rootLockVersion",
      "versionId",
      "versionNumber",
    ]) ||
    !isRecord(value.conversation) ||
    !exactKeys(value.conversation, [
      "id",
      "messageHistoryThroughSequenceNumber",
      "messages",
    ]) ||
    !isRecord(value.history) ||
    !exactKeys(value.history, [
      "canonicalCodePointCount",
      "canonicalUtf8ByteCount",
      "manifestChecksum",
      "strategyHistoryThroughVersionNumber",
      "strategyVersions",
    ])
  ) {
    throw new Error("Invalid Strategy agent sensitive input.");
  }
  const asOfDate = isoDate(value.asOfDate);
  const company = identity(value.company, "name");
  const role = identity(value.role, "title");
  const aliases = new Set<string>();
  const companyBrain = brain<CompanyBrainSection, CompanyBrainCoverage>(
    value.companyBrain,
    companyBrainSections,
    new Set(["supported", "unknown"]),
    "company",
    aliases,
  );
  const roleBrain = brain<RoleBrainSection, RoleBrainCoverage>(
    value.roleBrain,
    roleBrainSections,
    new Set(["covered", "not_covered"]),
    "role",
    aliases,
  );
  const promptId = uuid(value.prompt.id);
  const promptModel = boundedText(value.prompt.model, 255);
  const promptTemplate = strategyPromptTemplateIsLoadable(value.prompt.template)
    ? value.prompt.template
    : null;
  const promptSchemaHash =
    typeof value.prompt.schemaHash === "string" &&
    checksumPattern.test(value.prompt.schemaHash)
      ? value.prompt.schemaHash
      : null;
  const strategyId = uuid(value.strategy.id);
  const strategyVersionId = uuid(value.strategy.versionId);
  const strategyVersionNumber = integer(
    value.strategy.versionNumber,
    1,
    Number.MAX_SAFE_INTEGER,
  );
  const strategyRootLockVersion = integer(
    value.strategy.rootLockVersion,
    0,
    Number.MAX_SAFE_INTEGER,
  );
  const mappingContractId = value.strategy.mappingContractId;
  const strategySnapshot = (() => {
    if (mappingContractId === strategyCrustdataMappingContractIdV3) {
      const content = normalizeStrategyContentV3(value.strategy.content);
      if (!content.ok) return null;
      const grounding = normalizeStrategyGroundingManifestV3(
        value.strategy.grounding,
        content.value,
      );
      return grounding.ok
        ? Object.freeze({
            canonicalContent: canonicalStrategyContentJsonV3(
              content.value,
              mappingContractId,
            ),
            content: content.value,
            grounding: grounding.value,
          })
        : null;
    }
    if (mappingContractId === strategyCrustdataMappingContractIdV2) {
      const content = normalizeStrategyContentV2(value.strategy.content);
      if (!content.ok) return null;
      const grounding = normalizeStrategyGroundingManifestV2(
        value.strategy.grounding,
        content.value,
      );
      return grounding.ok
        ? Object.freeze({
            canonicalContent: canonicalStrategyContentJsonV2(
              content.value,
              mappingContractId,
            ),
            content: content.value,
            grounding: grounding.value,
          })
        : null;
    }
    if (mappingContractId === strategyGenerationMappingContractId) {
      const content = normalizeStrategyContentV1(value.strategy.content);
      if (!content.ok) return null;
      const grounding = normalizeStrategyGroundingManifestV1(
        value.strategy.grounding,
        content.value,
      );
      return grounding.ok
        ? Object.freeze({
            canonicalContent: canonicalStrategyContentJson(
              content.value,
              mappingContractId,
            ),
            content: content.value,
            grounding: grounding.value,
          })
        : null;
    }
    return null;
  })();
  const conversationId = uuid(value.conversation.id);
  const messageHistoryThroughSequenceNumber = integer(
    value.conversation.messageHistoryThroughSequenceNumber,
    1,
    1_000,
  );
  const strategyHistoryThroughVersionNumber = integer(
    value.history.strategyHistoryThroughVersionNumber,
    1,
    1_000,
  );
  const canonicalUtf8ByteCount = integer(
    value.history.canonicalUtf8ByteCount,
    1,
    900_000,
  );
  const canonicalCodePointCount = integer(
    value.history.canonicalCodePointCount,
    1,
    250_000,
  );
  const manifestChecksum =
    typeof value.history.manifestChecksum === "string" &&
    checksumPattern.test(value.history.manifestChecksum)
      ? value.history.manifestChecksum
      : null;
  if (
    value.schemaVersion !== 1 ||
    asOfDate === null ||
    company === null ||
    !("name" in company) ||
    role === null ||
    !("title" in role) ||
    companyBrain === null ||
    roleBrain === null ||
    promptId === null ||
    promptModel === null ||
    promptTemplate === null ||
    promptSchemaHash === null ||
    value.prompt.schemaVersion !== 1 ||
    !isRecord(value.prompt.outputSchema) ||
    strategyId === null ||
    strategyVersionId === null ||
    strategyVersionNumber === null ||
    strategyRootLockVersion === null ||
    (mappingContractId !== strategyGenerationMappingContractId &&
      mappingContractId !== strategyCrustdataMappingContractIdV2 &&
      mappingContractId !== strategyCrustdataMappingContractIdV3) ||
    strategySnapshot === null ||
    canonicalStrategyJson(value.strategy.content) !==
      canonicalStrategyJson(strategySnapshot?.content) ||
    canonicalStrategyJson(value.strategy.grounding) !==
      canonicalStrategyJson(strategySnapshot?.grounding) ||
    typeof value.strategy.contentChecksum !== "string" ||
    !checksumPattern.test(value.strategy.contentChecksum) ||
    value.strategy.contentChecksum !==
      sha256(strategySnapshot?.canonicalContent ?? "") ||
    typeof value.strategy.groundingChecksum !== "string" ||
    !checksumPattern.test(value.strategy.groundingChecksum) ||
    value.strategy.groundingChecksum !==
      sha256(canonicalStrategyGroundingJson(strategySnapshot?.grounding)) ||
    conversationId === null ||
    messageHistoryThroughSequenceNumber === null ||
    strategyHistoryThroughVersionNumber === null ||
    canonicalUtf8ByteCount === null ||
    canonicalCodePointCount === null ||
    manifestChecksum === null ||
    !Array.isArray(value.conversation.messages) ||
    !Array.isArray(value.history.strategyVersions)
  ) {
    throw new Error("Invalid Strategy agent sensitive input.");
  }
  const content = strategySnapshot.content;
  const grounding = strategySnapshot.grounding;
  const history = normalizeStrategyAgentHistoryManifestV1({
    conversationId,
    messageHistoryThroughSequenceNumber,
    messages: value.conversation.messages,
    schemaVersion: 1,
    strategyHistoryThroughVersionNumber,
    strategyId,
    strategyVersions: value.history.strategyVersions,
  });
  if (
    !history.ok ||
    canonicalStrategyAgentHistoryJson(history.value) !==
      canonicalStrategyAgentHistoryJson({
        conversationId,
        messageHistoryThroughSequenceNumber,
        messages: value.conversation.messages,
        schemaVersion: 1,
        strategyHistoryThroughVersionNumber,
        strategyId,
        strategyVersions: value.history.strategyVersions,
      }) ||
    sha256(canonicalStrategyAgentHistoryJson(history.value)) !==
      manifestChecksum
  ) {
    throw new Error("Invalid Strategy agent sensitive history.");
  }
  const capabilityContext =
    capabilityContextValue === null
      ? null
      : parseStrategyCrustCapabilityContextV1(capabilityContextValue);
  const capabilityContextChecksum =
    typeof capabilityContextChecksumValue === "string" &&
    checksumPattern.test(capabilityContextChecksumValue)
      ? capabilityContextChecksumValue
      : null;
  if (
    (capabilityContextValue === null) !==
      (capabilityContextChecksumValue === null) ||
    (capabilityContextValue !== null &&
      (capabilityContext === null ||
        capabilityContextChecksum === null ||
        (await checksumStrategyCrustCapabilityContextV1(capabilityContext)) !==
          capabilityContextChecksum)) ||
    ((mappingContractId === strategyCrustdataMappingContractIdV2 ||
      mappingContractId === strategyCrustdataMappingContractIdV3) &&
      capabilityContext === null)
  ) {
    throw new Error("Invalid Strategy agent capability context.");
  }
  const baseInput = {
    asOfDate,
    company,
    companyBrain,
    conversation: Object.freeze({
      id: conversationId,
      messageHistoryThroughSequenceNumber,
      messages: history.value.messages,
    }),
    history: Object.freeze({
      canonicalCodePointCount,
      canonicalUtf8ByteCount,
      manifestChecksum,
      strategyHistoryThroughVersionNumber,
      strategyVersions: history.value.strategyVersions,
    }),
    prompt: Object.freeze({
      id: promptId,
      model: promptModel,
      outputSchema: value.prompt.outputSchema,
      schemaHash: promptSchemaHash,
      schemaVersion: 1 as const,
      template: promptTemplate,
    }),
    role,
    roleBrain,
    schemaVersion: 1 as const,
    strategy: Object.freeze({
      content,
      contentChecksum: value.strategy.contentChecksum,
      grounding,
      groundingChecksum: value.strategy.groundingChecksum,
      id: strategyId,
      mappingContractId,
      rootLockVersion: strategyRootLockVersion,
      versionId: strategyVersionId,
      versionNumber: strategyVersionNumber,
    }),
  };
  const input = Object.freeze(
    capabilityContext === null
      ? baseInput
      : {
          ...baseInput,
          capabilityContext,
          capabilityContextChecksum: capabilityContextChecksum!,
        },
  ) as ExactStrategyAgentInput;
  const measurement = measureStrategyAgentInput(
    strategyAgentBusinessDataEnvelope(input),
    {
      messageCount: input.conversation.messages.length,
      strategyVersionCount: input.history.strategyVersions.length,
    },
  );
  const latestVersion = input.history.strategyVersions.at(-1);
  if (
    !measurement.withinBounds ||
    measurement.canonicalUtf8ByteCount !== canonicalUtf8ByteCount ||
    measurement.canonicalCodePointCount !== canonicalCodePointCount ||
    latestVersion?.id !== strategyVersionId ||
    latestVersion.versionNumber !== strategyVersionNumber ||
    latestVersion.contentChecksum !== input.strategy.contentChecksum ||
    latestVersion.groundingChecksum !== input.strategy.groundingChecksum
  ) {
    throw new Error("Invalid Strategy agent sensitive input bounds.");
  }
  return input;
}

async function mapSensitiveLoad(
  value: unknown,
): Promise<LoadStrategyAgentInputResult> {
  const rows = exactRows(value, [
    "capabilityContext",
    "capabilityContextChecksum",
    "inputEnvelopeChecksum",
    "inputJson",
    "outcome",
  ]);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid Strategy agent sensitive-load result.");
  }
  const row = rows[0]!;
  if (row.outcome === "loaded") {
    // Every retry would refuse the same claimed input, so it becomes a closed
    // outcome the worker fails the turn with instead of an error that holds
    // the lease until retries dead-letter the job.
    let input: ExactStrategyAgentInput;
    try {
      input = await mapSensitiveInput(
        row.inputJson,
        row.capabilityContext,
        row.capabilityContextChecksum,
      );
    } catch {
      return Object.freeze({ outcome: "input_invalid" });
    }
    if (
      typeof row.inputEnvelopeChecksum !== "string" ||
      !checksumPattern.test(row.inputEnvelopeChecksum) ||
      (await checksumStrategyAgentBusinessDataEnvelope(
        strategyAgentBusinessDataEnvelope(input),
      )) !== row.inputEnvelopeChecksum
    ) {
      return Object.freeze({ outcome: "input_invalid" });
    }
    return Object.freeze({
      input,
      outcome: "loaded",
    });
  }
  if (
    (row.outcome !== "claim_lost" &&
      row.outcome !== "history_integrity_failed" &&
      row.outcome !== "not_found" &&
      row.outcome !== "not_processing") ||
    row.inputJson !== null ||
    row.inputEnvelopeChecksum !== null ||
    row.capabilityContext !== null ||
    row.capabilityContextChecksum !== null
  ) {
    throw new Error("Invalid Strategy agent sensitive-load result.");
  }
  return Object.freeze({ outcome: row.outcome });
}

const claimKeys = [
  "aiRunId",
  "assistantMessageId",
  "errorCode",
  "executionAttemptNumber",
  "jobId",
  "outcome",
  "proposalId",
  "terminalStatus",
] as const;

function mapClaim(
  value: unknown,
  expectedJobId: string,
): ClaimStrategyAgentTurnResult {
  const rows = exactRows(value, claimKeys);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid Strategy agent claim result.");
  }
  const row = rows[0]!;
  if (row.outcome === "claimed") {
    const aiRunId = uuid(row.aiRunId);
    const jobId = uuid(row.jobId);
    const executionAttemptNumber = integer(row.executionAttemptNumber, 1, 6);
    if (
      aiRunId === null ||
      jobId !== expectedJobId ||
      executionAttemptNumber === null ||
      row.assistantMessageId !== null ||
      row.errorCode !== null ||
      row.proposalId !== null ||
      row.terminalStatus !== null
    ) {
      throw new Error("Invalid Strategy agent claim result.");
    }
    return Object.freeze({
      claim: Object.freeze({ aiRunId, executionAttemptNumber, jobId }),
      outcome: "claimed" as const,
    });
  }
  if (
    row.outcome !== "already_terminal" &&
    row.outcome !== "busy" &&
    row.outcome !== "cancelled" &&
    row.outcome !== "not_found" &&
    row.outcome !== "prompt_retired" &&
    row.outcome !== "replayed" &&
    row.outcome !== "stale_input"
  ) {
    throw new Error("Invalid Strategy agent claim result.");
  }
  const jobId = nullableUuid(row.jobId);
  const assistantMessageId = nullableUuid(row.assistantMessageId);
  const proposalId = nullableUuid(row.proposalId);
  const errorCode = nullableSafeCode(row.errorCode);
  if (
    jobId === undefined ||
    (jobId !== null && jobId !== expectedJobId) ||
    assistantMessageId === undefined ||
    proposalId === undefined ||
    errorCode === undefined ||
    row.aiRunId !== null ||
    row.executionAttemptNumber !== null ||
    (row.terminalStatus !== null &&
      (typeof row.terminalStatus !== "string" ||
        !workStatuses.has(row.terminalStatus)))
  ) {
    throw new Error("Invalid Strategy agent claim result.");
  }
  if (row.outcome === "replayed") {
    if (
      jobId !== expectedJobId ||
      assistantMessageId === null ||
      row.terminalStatus !== "succeeded" ||
      errorCode !== null
    ) {
      throw new Error("Invalid Strategy agent claim result.");
    }
    return Object.freeze({
      assistantMessageId,
      errorCode: null,
      jobId,
      outcome: "replayed" as const,
      proposalId,
      terminalStatus: "succeeded" as const,
    });
  }
  if (
    assistantMessageId !== null ||
    proposalId !== null ||
    (row.outcome === "busy" &&
      (jobId !== expectedJobId ||
        row.terminalStatus !== null ||
        errorCode !== null)) ||
    (row.outcome === "not_found" &&
      (row.terminalStatus !== null || errorCode !== null)) ||
    (row.outcome === "already_terminal" &&
      (jobId !== expectedJobId ||
        (row.terminalStatus !== "cancelled" &&
          row.terminalStatus !== "dead_lettered" &&
          row.terminalStatus !== "failed") ||
        errorCode === null)) ||
    (row.outcome === "cancelled" &&
      (jobId !== expectedJobId ||
        row.terminalStatus !== "cancelled" ||
        (errorCode !== "requester_revoked" &&
          errorCode !== "role_or_company_inactive"))) ||
    (row.outcome === "prompt_retired" &&
      (jobId !== expectedJobId ||
        row.terminalStatus !== "failed" ||
        errorCode !== "prompt_retired")) ||
    (row.outcome === "stale_input" &&
      (jobId !== expectedJobId ||
        row.terminalStatus !== "cancelled" ||
        errorCode !== "stale_input"))
  ) {
    throw new Error("Invalid Strategy agent claim result.");
  }
  return Object.freeze({
    assistantMessageId,
    errorCode,
    jobId,
    outcome: row.outcome,
    proposalId,
    terminalStatus: row.terminalStatus as string | null,
  });
}

const completionKeys = [
  "assistantMessageId",
  "assistantSequenceNumber",
  "outcome",
  "proposalId",
  "proposalStatus",
  "sourceCount",
] as const;

function mapCompletion(value: unknown): CompleteStrategyAgentTurnResult {
  const rows = exactRows(value, completionKeys);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid Strategy agent completion result.");
  }
  const row = rows[0]!;
  if (
    row.outcome !== "claim_lost" &&
    row.outcome !== "created" &&
    row.outcome !== "invalid_output" &&
    row.outcome !== "not_found" &&
    row.outcome !== "not_processing" &&
    row.outcome !== "prompt_retired" &&
    row.outcome !== "replayed" &&
    row.outcome !== "requester_revoked" &&
    row.outcome !== "role_inactive" &&
    row.outcome !== "stale_input"
  ) {
    throw new Error("Invalid Strategy agent completion result.");
  }
  const assistantMessageId = nullableUuid(row.assistantMessageId);
  const assistantSequenceNumber =
    row.assistantSequenceNumber === null
      ? null
      : integer(row.assistantSequenceNumber, 1, 1_000);
  const proposalId = nullableUuid(row.proposalId);
  const sourceCount = integer(row.sourceCount, 0, 200);
  const succeeded = row.outcome === "created" || row.outcome === "replayed";
  if (
    assistantMessageId === undefined ||
    (row.assistantSequenceNumber !== null &&
      assistantSequenceNumber === null) ||
    proposalId === undefined ||
    sourceCount === null ||
    (row.proposalStatus !== null &&
      row.proposalStatus !== "no_change" &&
      row.proposalStatus !== "pending") ||
    (succeeded &&
      (assistantMessageId === null ||
        assistantSequenceNumber === null ||
        (proposalId === null) !== (row.proposalStatus === null))) ||
    (!succeeded &&
      (assistantMessageId !== null ||
        assistantSequenceNumber !== null ||
        proposalId !== null ||
        row.proposalStatus !== null ||
        sourceCount !== 0))
  ) {
    throw new Error("Invalid Strategy agent completion result.");
  }
  return Object.freeze({
    assistantMessageId,
    assistantSequenceNumber,
    outcome: row.outcome,
    proposalId,
    proposalStatus: row.proposalStatus,
    sourceCount,
  });
}

function mapSimpleOutcome<Outcome extends string>(
  value: unknown,
  outcomes: readonly Outcome[],
): Outcome {
  const rows = exactRows(value, ["outcome"]);
  if (
    rows === null ||
    rows.length !== 1 ||
    typeof rows[0]!.outcome !== "string" ||
    !outcomes.includes(rows[0]!.outcome as Outcome)
  ) {
    throw new Error("Invalid Strategy agent command result.");
  }
  return rows[0]!.outcome as Outcome;
}

/** Strict adapter for protected Strategy-agent member and worker functions. */
export function createStrategyAgentRepository(
  execute: StrategyAgentQueryExecutor,
  createError: ErrorFactory = () =>
    new Error("Strategy agent database unavailable."),
): StrategyAgentRepository {
  return Object.freeze({
    async submitMessage(
      command: Parameters<StrategyAgentCommandStore["submitMessage"]>[0],
    ) {
      try {
        const input = exactCommandBase(command);
        const conversationId = nullableUuid(command.conversationId);
        const message = normalizeStrategyAgentMemberMessage(command.message);
        if (
          input === null ||
          conversationId === undefined ||
          message === null ||
          message !== command.message
        ) {
          throw new Error("Invalid Strategy agent submit input.");
        }
        const rows = await execute`
          select submitted.outcome,
            submitted.company_id::text as "companyId",
            submitted.role_id::text as "roleId",
            submitted.strategy_id::text as "strategyId",
            submitted.conversation_id::text as "conversationId",
            submitted.member_message_id::text as "memberMessageId",
            submitted.job_id::text as "jobId",
            submitted.outbox_event_id::text as "outboxEventId",
            submitted.correlation_id::text as "correlationId",
            submitted.attempt_number as "attemptNumber",
            submitted.replayed
          from private.submit_strategy_agent_message(
            ${input.actorMemberId}::pg_catalog.uuid,
            ${input.actorAuthUserId}::pg_catalog.uuid,
            ${input.roleId}::pg_catalog.uuid,
            ${conversationId}::pg_catalog.uuid,
            ${input.expectedCurrentVersionId}::pg_catalog.uuid,
            ${input.expectedContentChecksum}::pg_catalog.text,
            ${input.expectedRootLockVersion}::pg_catalog.int8,
            ${input.expectedRoleBrainVersionId}::pg_catalog.uuid,
            ${input.expectedCompanyBrainVersionId}::pg_catalog.uuid,
            ${message}::pg_catalog.text,
            ${input.idempotencyKey}::pg_catalog.uuid,
            ${input.correlationId}::pg_catalog.uuid
          ) as submitted
        `;
        return mapCommandResult(
          rows,
          input,
          submitFailureOutcomes,
        ) as SubmitStrategyAgentMessagePortResult;
      } catch {
        throw createError();
      }
    },
    async retryTurn(command: RetryStrategyAgentTurnCommand) {
      try {
        const input = exactCommandBase(command);
        const terminalJobId = uuid(command.terminalJobId);
        if (input === null || terminalJobId === null) {
          throw new Error("Invalid Strategy agent retry input.");
        }
        const rows = await execute`
          select retried.outcome,
            retried.company_id::text as "companyId",
            retried.role_id::text as "roleId",
            retried.strategy_id::text as "strategyId",
            retried.conversation_id::text as "conversationId",
            retried.member_message_id::text as "memberMessageId",
            retried.job_id::text as "jobId",
            retried.outbox_event_id::text as "outboxEventId",
            retried.correlation_id::text as "correlationId",
            retried.attempt_number as "attemptNumber",
            retried.replayed
          from private.retry_strategy_agent_turn(
            ${input.actorMemberId}::pg_catalog.uuid,
            ${input.actorAuthUserId}::pg_catalog.uuid,
            ${input.roleId}::pg_catalog.uuid,
            ${terminalJobId}::pg_catalog.uuid,
            ${input.expectedCurrentVersionId}::pg_catalog.uuid,
            ${input.expectedContentChecksum}::pg_catalog.text,
            ${input.expectedRootLockVersion}::pg_catalog.int8,
            ${input.expectedRoleBrainVersionId}::pg_catalog.uuid,
            ${input.expectedCompanyBrainVersionId}::pg_catalog.uuid,
            ${input.idempotencyKey}::pg_catalog.uuid,
            ${input.correlationId}::pg_catalog.uuid
          ) as retried
        `;
        return mapCommandResult(
          rows,
          input,
          retryFailureOutcomes,
        ) as RetryStrategyAgentTurnPortResult;
      } catch {
        throw createError();
      }
    },
    async reject(command: RejectStrategyChangeProposalCommand) {
      try {
        const input = canonicalProposalCommand(command);
        if (input === null)
          throw new Error("Invalid Strategy rejection input.");
        const rows = await execute`
          select rejected.outcome,
            rejected.strategy_id::text as "strategyId",
            rejected.proposal_id::text as "proposalId",
            rejected.proposal_status as "proposalStatus",
            rejected.replayed
          from private.reject_strategy_change_proposal(
            ${input.actorMemberId}::pg_catalog.uuid,
            ${input.actorAuthUserId}::pg_catalog.uuid,
            ${input.roleId}::pg_catalog.uuid,
            ${input.proposalId}::pg_catalog.uuid,
            ${input.proposalChecksum}::pg_catalog.text,
            ${input.idempotencyKey}::pg_catalog.uuid,
            ${input.correlationId}::pg_catalog.uuid
          ) as rejected
        `;
        return mapReject(rows, input.proposalId);
      } catch {
        throw createError();
      }
    },
    async confirm(command: ConfirmStrategyChangeProposalCommand) {
      try {
        const input = canonicalProposalCommand(command);
        const expectedCurrentVersionId = uuid(command.expectedCurrentVersionId);
        if (
          input === null ||
          expectedCurrentVersionId === null ||
          !checksumPattern.test(command.expectedContentChecksum) ||
          !Number.isSafeInteger(command.expectedRootLockVersion) ||
          command.expectedRootLockVersion < 0 ||
          typeof command.warningAcknowledged !== "boolean"
        ) {
          throw new Error("Invalid Strategy confirmation input.");
        }
        const rows = await execute`
          select confirmed.outcome,
            confirmed.strategy_id::text as "strategyId",
            confirmed.proposal_id::text as "proposalId",
            confirmed.proposal_status as "proposalStatus",
            confirmed.strategy_version_id::text as "strategyVersionId",
            confirmed.strategy_version_number as "strategyVersionNumber",
            confirmed.feedback_event_id::text as "feedbackEventId",
            confirmed.content_checksum as "contentChecksum",
            confirmed.grounding_checksum as "groundingChecksum",
            confirmed.strategy_root_lock_version as "strategyRootLockVersion",
            confirmed.replayed
          from private.confirm_strategy_change_proposal(
            ${input.actorMemberId}::pg_catalog.uuid,
            ${input.actorAuthUserId}::pg_catalog.uuid,
            ${input.roleId}::pg_catalog.uuid,
            ${input.proposalId}::pg_catalog.uuid,
            ${input.proposalChecksum}::pg_catalog.text,
            ${expectedCurrentVersionId}::pg_catalog.uuid,
            ${command.expectedContentChecksum}::pg_catalog.text,
            ${command.expectedRootLockVersion}::pg_catalog.int8,
            ${command.warningAcknowledged}::pg_catalog.bool,
            ${input.idempotencyKey}::pg_catalog.uuid,
            ${input.correlationId}::pg_catalog.uuid
          ) as confirmed
        `;
        return mapConfirm(rows, input.proposalId);
      } catch {
        throw createError();
      }
    },
    async loadConversation(query: LoadStrategyConversationQuery) {
      try {
        const actorMemberId = uuid(query.actorMemberId);
        const actorAuthUserId = uuid(query.actorAuthUserId);
        const roleId = uuid(query.roleId);
        const beforeMessageId = nullableUuid(query.beforeMessageId);
        const beforeSequenceNumber =
          query.beforeSequenceNumber === null
            ? null
            : integer(query.beforeSequenceNumber, 1, Number.MAX_SAFE_INTEGER);
        if (
          actorMemberId === null ||
          actorAuthUserId === null ||
          roleId === null ||
          beforeMessageId === undefined ||
          (query.beforeSequenceNumber !== null &&
            beforeSequenceNumber === null) ||
          (beforeMessageId === null) !== (beforeSequenceNumber === null)
        ) {
          throw new Error("Invalid Strategy conversation input.");
        }
        const rows = await execute`
          select loaded.outcome,
            loaded.conversation_json as "conversationJson"
          from private.load_role_strategy_conversation(
            ${actorMemberId}::pg_catalog.uuid,
            ${actorAuthUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid,
            ${beforeSequenceNumber}::pg_catalog.int4,
            ${beforeMessageId}::pg_catalog.uuid
          ) as loaded
        `;
        return mapConversationResult(rows, roleId);
      } catch {
        throw createError();
      }
    },
    async registerStrategyWorkflowRun(
      command: Parameters<StrategyAgentStore["registerStrategyWorkflowRun"]>[0],
    ) {
      try {
        const jobId = uuid(command.jobId);
        const outboxEventId = uuid(command.outboxEventId);
        const correlationId = uuid(command.correlationId);
        const workflowRunId = boundedText(command.workflowRunId, 255);
        if (
          jobId === null ||
          outboxEventId === null ||
          correlationId === null ||
          workflowRunId === null
        ) {
          throw new Error("Invalid Strategy workflow registration input.");
        }
        const rows = await execute`
          select registered.outcome,
            registered.job_status::text as "jobStatus",
            registered.version_id::text as "versionId"
          from private.register_strategy_workflow_run(
            ${jobId}::pg_catalog.uuid,
            ${outboxEventId}::pg_catalog.uuid,
            ${workflowRunId}::pg_catalog.text,
            ${correlationId}::pg_catalog.uuid
          ) as registered
        `;
        return mapRegistration(rows);
      } catch {
        throw createError();
      }
    },
    async claimStrategyAgentTurn(
      command: Parameters<StrategyAgentStore["claimStrategyAgentTurn"]>[0],
    ) {
      try {
        const jobId = uuid(command.jobId);
        const outboxEventId = uuid(command.outboxEventId);
        const correlationId = uuid(command.correlationId);
        const claimToken = uuid(command.claimToken);
        const workflowRunId = boundedText(command.workflowRunId, 255);
        if (
          jobId === null ||
          outboxEventId === null ||
          correlationId === null ||
          claimToken === null ||
          workflowRunId === null ||
          command.leaseSeconds !== 120
        ) {
          throw new Error("Invalid Strategy agent claim input.");
        }
        const rows = await execute`
          select claimed.outcome,
            claimed.job_id::text as "jobId",
            claimed.ai_run_id::text as "aiRunId",
            claimed.execution_attempt_number as "executionAttemptNumber",
            claimed.terminal_status::text as "terminalStatus",
            claimed.error_code as "errorCode",
            claimed.assistant_message_id::text as "assistantMessageId",
            claimed.proposal_id::text as "proposalId"
          from private.claim_strategy_agent_turn(
            ${jobId}::pg_catalog.uuid,
            ${outboxEventId}::pg_catalog.uuid,
            ${workflowRunId}::pg_catalog.text,
            ${correlationId}::pg_catalog.uuid,
            ${claimToken}::pg_catalog.uuid,
            ${command.leaseSeconds}::pg_catalog.int4
          ) as claimed
        `;
        return mapClaim(rows, jobId);
      } catch {
        throw createError();
      }
    },
    async loadStrategyAgentInput(
      command: Parameters<StrategyAgentStore["loadStrategyAgentInput"]>[0],
    ) {
      try {
        const jobId = uuid(command.jobId);
        const claimToken = uuid(command.claimToken);
        if (jobId === null || claimToken === null) {
          throw new Error("Invalid Strategy agent input-load input.");
        }
        const rows = await execute`
          select loaded.outcome, loaded.input_json as "inputJson",
            loaded.input_envelope_checksum as "inputEnvelopeChecksum",
            loaded.capability_context_json as "capabilityContext",
            loaded.capability_context_checksum as "capabilityContextChecksum"
          from private.load_strategy_agent_input(
            ${jobId}::pg_catalog.uuid,
            ${claimToken}::pg_catalog.uuid
          ) as loaded
        `;
        return await mapSensitiveLoad(rows);
      } catch {
        throw createError();
      }
    },
    async heartbeatStrategyAgentTurn(
      command: Parameters<StrategyAgentStore["heartbeatStrategyAgentTurn"]>[0],
    ) {
      try {
        const jobId = uuid(command.jobId);
        const claimToken = uuid(command.claimToken);
        if (
          jobId === null ||
          claimToken === null ||
          command.leaseSeconds !== 120
        ) {
          throw new Error("Invalid Strategy agent heartbeat input.");
        }
        const rows = await execute`
          select heartbeat.outcome
          from private.heartbeat_strategy_agent_turn(
            ${jobId}::pg_catalog.uuid,
            ${claimToken}::pg_catalog.uuid,
            ${command.leaseSeconds}::pg_catalog.int4
          ) as heartbeat
        `;
        return Object.freeze({
          outcome: mapSimpleOutcome(rows, [
            "claim_lost",
            "extended",
            "not_processing",
          ] as const),
        });
      } catch {
        throw createError();
      }
    },
    async completeStrategyAgentTurn(command: CompleteStrategyAgentTurnCommand) {
      try {
        if (
          !validMetadata(command) ||
          (command.proposalChecksum !== null &&
            !checksumPattern.test(command.proposalChecksum)) ||
          (command.diffChecksum !== null &&
            !checksumPattern.test(command.diffChecksum)) ||
          (command.proposalChecksum === null) !==
            (command.diffChecksum === null)
        ) {
          throw new Error("Invalid Strategy agent completion input.");
        }
        const rows = await execute`
          select completed.outcome,
            completed.assistant_message_id::text as "assistantMessageId",
            completed.assistant_sequence_number as "assistantSequenceNumber",
            completed.proposal_id::text as "proposalId",
            completed.proposal_status as "proposalStatus",
            completed.source_count as "sourceCount"
          from private.complete_strategy_agent_turn(
            ${uuid(command.jobId)}::pg_catalog.uuid,
            ${uuid(command.aiRunId)}::pg_catalog.uuid,
            ${uuid(command.claimToken)}::pg_catalog.uuid,
            ${command.output}::pg_catalog.jsonb,
            ${command.proposalChecksum}::pg_catalog.text,
            ${command.diffChecksum}::pg_catalog.text,
            ${command.inputTokenCount}::pg_catalog.int4,
            ${command.outputTokenCount}::pg_catalog.int4,
            ${command.usageMeasurementStatus}::pg_catalog.text,
            ${command.providerResponseId}::pg_catalog.text
          ) as completed
        `;
        return mapCompletion(rows);
      } catch {
        throw createError();
      }
    },
    async failStrategyAgentTurn(
      command: Parameters<StrategyAgentStore["failStrategyAgentTurn"]>[0],
    ) {
      try {
        if (
          !validMetadata(command) ||
          !agentErrorCodeSet.has(command.errorCode) ||
          command.retryable !== strategyAgentErrorIsRetryable(command.errorCode)
        ) {
          throw new Error("Invalid Strategy agent failure input.");
        }
        const rows = await execute`
          select failed.outcome, failed.job_status::text as "jobStatus"
          from private.fail_strategy_agent_turn(
            ${uuid(command.jobId)}::pg_catalog.uuid,
            ${uuid(command.aiRunId)}::pg_catalog.uuid,
            ${uuid(command.claimToken)}::pg_catalog.uuid,
            ${command.errorCode}::pg_catalog.text,
            ${command.retryable}::pg_catalog.bool,
            ${command.inputTokenCount}::pg_catalog.int4,
            ${command.outputTokenCount}::pg_catalog.int4,
            ${command.usageMeasurementStatus}::pg_catalog.text,
            ${command.providerResponseId}::pg_catalog.text
          ) as failed
        `;
        const mapped = exactRows(rows, ["jobStatus", "outcome"]);
        if (
          mapped === null ||
          mapped.length !== 1 ||
          (mapped[0]!.outcome !== "claim_lost" &&
            mapped[0]!.outcome !== "dead_lettered" &&
            mapped[0]!.outcome !== "failed" &&
            mapped[0]!.outcome !== "retry_scheduled") ||
          (mapped[0]!.outcome === "claim_lost" &&
            mapped[0]!.jobStatus !== null) ||
          (mapped[0]!.outcome === "retry_scheduled" &&
            mapped[0]!.jobStatus !== "pending") ||
          (mapped[0]!.outcome === "dead_lettered" &&
            mapped[0]!.jobStatus !== "dead_lettered") ||
          (mapped[0]!.outcome === "failed" && mapped[0]!.jobStatus !== "failed")
        ) {
          throw new Error("Invalid Strategy agent failure result.");
        }
        return Object.freeze({
          jobStatus: mapped[0]!.jobStatus as
            "dead_lettered" | "failed" | "pending" | null,
          outcome: mapped[0]!.outcome,
        });
      } catch {
        throw createError();
      }
    },
    async deadLetterStrategyAgentTurn(
      command: Parameters<StrategyAgentStore["deadLetterStrategyAgentTurn"]>[0],
    ) {
      try {
        const jobId = uuid(command.jobId);
        const outboxEventId = uuid(command.outboxEventId);
        const correlationId = uuid(command.correlationId);
        const workflowRunId = boundedText(command.workflowRunId, 255);
        if (
          jobId === null ||
          outboxEventId === null ||
          correlationId === null ||
          workflowRunId === null
        ) {
          throw new Error("Invalid Strategy agent dead-letter input.");
        }
        const rows = await execute`
          select finalized.outcome
          from private.dead_letter_strategy_agent_turn(
            ${jobId}::pg_catalog.uuid,
            ${outboxEventId}::pg_catalog.uuid,
            ${workflowRunId}::pg_catalog.text,
            ${correlationId}::pg_catalog.uuid
          ) as finalized
        `;
        return Object.freeze({
          outcome: mapSimpleOutcome(rows, [
            "claim_lost",
            "finalized",
            "not_eligible",
            "replayed",
          ] as const),
        });
      } catch {
        throw createError();
      }
    },
  });
}
