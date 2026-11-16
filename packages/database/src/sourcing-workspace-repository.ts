import type {
  ApplySourcingAnalysisSuggestionPortCommand,
  ApplySourcingAnalysisSuggestionPortResult,
  ArchiveSourcingChatThreadPortCommand,
  ArchiveSourcingChatThreadPortResult,
  CreateSourcingChatThreadPortCommand,
  CreateSourcingChatThreadPortResult,
  LoadSourcingWorkspacePortResult,
  RenameSourcingChatThreadPortCommand,
  RenameSourcingChatThreadPortResult,
  RestoreSourcingChatThreadPortCommand,
  RestoreSourcingChatThreadPortResult,
  SaveSourcingChecklistTuningPortCommand,
  SaveSourcingChecklistTuningPortResult,
  SaveSourcingStrategyEditPortCommand,
  SaveSourcingStrategyEditPortResult,
  SetSourcingAnalysisSuggestionStatusPortCommand,
  SetSourcingAnalysisSuggestionStatusPortResult,
  SetSourcingStrategyApprovalPortCommand,
  SetSourcingStrategyApprovalPortResult,
  SourcingAnalysisPort,
  SourcingWorkspaceActor,
  SourcingWorkspacePort,
  SourcingWorkspacePortActiveRun,
  SourcingWorkspacePortApproval,
  SourcingWorkspacePortLatestRun,
  SourcingWorkspacePortThread,
  SourcingWorkspacePortTurn,
  SourcingWorkspacePortVersion,
} from "@provena/application";

import {
  readSourcingLatestRunExaKeys,
  readSourcingThreadExaKeys,
  readSourcingTurnExaKeys,
  readSourcingVersionExaKeys,
  requireMemberMessageUnlessSystem,
  sourcingExaLatestRunKeys,
  sourcingExaThreadKeys,
  sourcingExaTurnKeys,
  sourcingExaVersionKeys,
} from "./sourcing-exa-reads.ts";
import {
  hasExactKeys,
  isRecord,
  normalizeUuidInput,
  readBoolean,
  readInteger,
  readMember,
  readNullableInteger,
  readNullableUuid,
  readSingleRow,
  readUuid,
} from "./triage-repository-values.ts";

/**
 * Adapt the guarded sourcing doors in `private` to the application port. The
 * functions are the authority; this adapter refuses to send a command it
 * cannot describe and refuses to believe a result it cannot verify -- the
 * spec itself is read back as opaque jsonb and left for the application layer
 * to parse against `sourcingSearchSpecSchema`, because that schema is a
 * business contract this adapter has no reason to know.
 */

export type SourcingWorkspaceQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

type SourcingWorkspaceErrorFactory = () => Error;

const maximumIdempotencyKeyLength = 200;
const maximumDisplayTextLength = 20_000;
const maximumChangeReasonLength = 2_000;
const maximumMemberNameLength = 200;
const maximumSourceLength = 64;
const maximumVersionNumber = 2_147_483_647;

const loadKeys = Object.freeze([
  "outcome",
  "roleBrainApproved",
  "strategyId",
  "lockVersion",
  "currentVersionId",
  "latestApprovedVersionId",
  "currentVersion",
  "turns",
  "latestRun",
  "approval",
  "runActive",
  "latestEstimate",
  "threads",
  "activeRun",
] as const);

const threadKeys = Object.freeze([
  "id",
  "threadNumber",
  "title",
  "createdAt",
  "archivedAt",
  "archivedByName",
  "lockVersion",
  "approved",
  "hasActiveTurn",
  "lastActivityAt",
  ...sourcingExaThreadKeys,
] as const);

const activeRunKeys = Object.freeze([
  "runId",
  "runNumber",
  "status",
  "strategyId",
  "threadNumber",
  "threadTitle",
] as const);

const maximumThreadTitleLength = 80;
const maximumThreadNumber = 2_147_483_647;

const latestRunKeys = Object.freeze([
  "id",
  "runNumber",
  "status",
  "batchSize",
  "returnedCount",
  "netNewCount",
  "failureCode",
  "createdAt",
  "completedAt",
  "requestedMatchCount",
  "scannedCount",
  "matchCount",
  "nearMissCount",
  "hiddenCount",
  "pendingJudgementCount",
  "poolTotalCount",
  "creditsUsedMilli",
  "companyCreditsUsedMilli",
  "creditCapMilli",
  "creditsKnown",
  "stopReason",
  "pageCount",
  "strategyVersionId",
  "requirementPassCounts",
  "lineageKind",
  "parentRunId",
  "lineageScanPoolAsOfDate",
  "lineageScanVersionId",
  "resultMatchCount",
  "resultNearMissCount",
  "recheckedCount",
  "notRecheckedCount",
  "findMore",
  ...sourcingExaLatestRunKeys,
] as const);

const findMoreKeys = Object.freeze(["available", "reason"] as const);

const lineageKindValues: ReadonlySet<string> = new Set([
  "continuation",
  "rescore",
]);

const maximumBatchSize = 500;
const maximumCount = 2_147_483_647;
const maximumRunNumber = 2_147_483_647;

const approvalKeys = Object.freeze([
  "versionId",
  "versionNumber",
  "approvedAt",
  "approvedByName",
] as const);

const turnKeys = Object.freeze([
  "id",
  "status",
  "progressLabel",
  "progressDetail",
  "kind",
  "memberMessage",
  "agentReply",
  "assumptions",
  "preview",
  "webSources",
  "questions",
  "answers",
  "estimate",
  "errorCode",
  "baseVersionId",
  "baseVersionNumber",
  "resultVersionId",
  "createdAt",
  "completedAt",
  "analysis",
  ...sourcingExaTurnKeys,
] as const);

const maximumAssumptionCount = 8;
const maximumAssumptionLength = 300;
const maximumProgressDetailLength = 120;

const saveKeys = Object.freeze([
  "outcome",
  "strategyId",
  "versionId",
  "versionNumber",
  "lockVersion",
] as const);

const versionKeys = Object.freeze([
  "id",
  "versionNumber",
  "source",
  "spec",
  "filtersDisplayText",
  "criteriaDisplayText",
  "changeReason",
  "createdAt",
  "createdByName",
  ...sourcingExaVersionKeys,
] as const);

const loadOutcomes = Object.freeze([
  "actor_forbidden",
  "loaded",
  "role_not_found",
  "thread_not_found",
] as const);

const saveOutcomes = Object.freeze([
  "actor_forbidden",
  "conflict",
  "invalid_request",
  "replayed",
  "role_brain_not_approved",
  "role_locked",
  "role_not_found",
  "saved",
  "thread_archived",
  "thread_not_found",
  "thread_required",
] as const);

const checklistTuningSaveKeys = Object.freeze([
  "outcome",
  "strategyId",
  "versionId",
  "versionNumber",
  "lockVersion",
  "rescoreRunId",
  "rescoreJobId",
] as const);

const checklistTuningSaveOutcomes = Object.freeze([
  "actor_forbidden",
  "conflict",
  "invalid_request",
  "replayed",
  "role_brain_not_approved",
  "role_locked",
  "role_not_found",
  "run_active",
  "saved",
  "thread_archived",
  "thread_not_found",
  "thread_required",
] as const);

const applyAnalysisKeys = saveKeys;

const applyAnalysisOutcomes = Object.freeze([
  "actor_forbidden",
  "already_applied",
  "conflict",
  "invalid_request",
  "replayed",
  "role_brain_not_approved",
  "role_locked",
  "role_not_found",
  "saved",
  "suggestion_dismissed",
  "suggestion_not_found",
  "thread_archived",
  "thread_not_found",
] as const);

const analysisStatusKeys = Object.freeze([
  "outcome",
  "suggestionId",
  "status",
] as const);

const analysisStatusOutcomes = Object.freeze([
  "actor_forbidden",
  "invalid_request",
  "role_brain_not_approved",
  "role_locked",
  "role_not_found",
  "suggestion_applied",
  "suggestion_not_found",
  "thread_archived",
  "thread_not_found",
  "unchanged",
  "updated",
] as const);

const analysisSuggestionStatuses = Object.freeze([
  "applied",
  "dismissed",
  "pending",
] as const);

const approvalSaveKeys = Object.freeze([
  "outcome",
  "strategyId",
  "lockVersion",
  "latestApprovedVersionId",
] as const);

const approvalOutcomes = Object.freeze([
  "actor_forbidden",
  "approved",
  "conflict",
  "invalid_request",
  "role_brain_not_approved",
  "role_locked",
  "role_not_found",
  "run_active",
  "strategy_empty",
  "thread_archived",
  "thread_not_found",
  "thread_required",
  "withdrawn",
] as const);

const createThreadKeys = Object.freeze([
  "outcome",
  "strategyId",
  "threadNumber",
  "lockVersion",
  "wasReplayed",
] as const);

const createThreadOutcomes = Object.freeze([
  "actor_forbidden",
  "created",
  "invalid_request",
  "replayed",
  "role_locked",
  "role_not_found",
  "thread_limit",
] as const);

const renameThreadKeys = Object.freeze([
  "outcome",
  "strategyId",
  "title",
  "lockVersion",
] as const);

const renameThreadOutcomes = Object.freeze([
  "actor_forbidden",
  "conflict",
  "invalid_request",
  "renamed",
  "role_locked",
  "role_not_found",
  "thread_archived",
  "thread_not_found",
] as const);

const archiveThreadKeys = Object.freeze([
  "outcome",
  "strategyId",
  "lockVersion",
  "archivedAt",
] as const);

const archiveThreadOutcomes = Object.freeze([
  "actor_forbidden",
  "archived",
  "invalid_request",
  "role_locked",
  "role_not_found",
  "run_active",
  "thread_not_found",
  "turn_in_flight",
] as const);

const restoreThreadKeys = Object.freeze([
  "outcome",
  "strategyId",
  "lockVersion",
] as const);

const restoreThreadOutcomes = Object.freeze([
  "actor_forbidden",
  "conversation_thread_open",
  "invalid_request",
  "restored",
  "role_locked",
  "role_not_found",
  "thread_limit",
  "thread_not_found",
] as const);

function fail(): never {
  throw new Error("Invalid sourcing workspace result.");
}

function readText(value: unknown, maximum: number): string {
  if (typeof value !== "string" || value.length > maximum || value === "") {
    fail();
  }
  return value;
}

function readNullableText(value: unknown, maximum: number): string | null {
  return value === null ? null : readText(value, maximum);
}

function readBigInt(value: unknown): bigint {
  if (typeof value === "bigint" && value >= BigInt(0)) return value;
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) {
    return BigInt(value);
  }
  fail();
}

function readNullableBigInt(value: unknown): bigint | null {
  return value === null ? null : readBigInt(value);
}

function readIsoDate(value: unknown): Date {
  if (typeof value !== "string") fail();
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) fail();
  return parsed;
}

function mapVersion(value: unknown): SourcingWorkspacePortVersion | null {
  if (value === null) return null;
  if (!isRecord(value) || !hasExactKeys(value, versionKeys)) fail();
  return Object.freeze({
    changeReason: readNullableText(
      value.changeReason,
      maximumChangeReasonLength,
    ),
    // The document carries an ISO string rather than a Date: it came back
    // inside jsonb rather than as a column.
    createdAt: readIsoDate(value.createdAt),
    createdByName: readNullableText(
      value.createdByName,
      maximumMemberNameLength,
    ),
    criteriaDisplayText: readText(
      value.criteriaDisplayText,
      maximumDisplayTextLength,
    ),
    filtersDisplayText: readText(
      value.filtersDisplayText,
      maximumDisplayTextLength,
    ),
    id: readUuid(value.id),
    ...readSourcingVersionExaKeys(value),
    // The source enum is a business vocabulary the application layer owns;
    // this adapter only proves it is some non-empty string.
    source: readText(value.source, maximumSourceLength),
    spec: value.spec,
    versionNumber: readInteger(value.versionNumber, 1, maximumVersionNumber),
  });
}

function readAssumptions(value: unknown): readonly string[] {
  if (!Array.isArray(value) || value.length > maximumAssumptionCount) fail();
  return Object.freeze(
    value.map((entry) => readText(entry, maximumAssumptionLength)),
  );
}

function mapTurn(value: unknown): SourcingWorkspacePortTurn {
  if (!isRecord(value) || !hasExactKeys(value, turnKeys)) fail();
  const exa = readSourcingTurnExaKeys(value);
  requireMemberMessageUnlessSystem(value.memberMessage, exa.turnIntent);
  return Object.freeze({
    agentReply: readNullableText(value.agentReply, maximumDisplayTextLength),
    // PRO-467. Opaque jsonb (or null): the application layer parses it
    // against `sourcingStrategyAnalysisRecordSchema`, exactly like `preview`.
    analysis: value.analysis,
    // S4 (PRO-304). Opaque jsonb (or null): the application layer parses it
    // against its own locally-owned resolved-answer shape, exactly like
    // `preview`.
    answers: value.answers,
    assumptions: readAssumptions(value.assumptions),
    baseVersionId: readNullableUuid(value.baseVersionId),
    baseVersionNumber: readNullableInteger(
      value.baseVersionNumber,
      1,
      maximumVersionNumber,
    ),
    completedAt:
      value.completedAt === null ? null : readIsoDate(value.completedAt),
    components: exa.components,
    costMicroUsd: exa.costMicroUsd,
    createdAt: readIsoDate(value.createdAt),
    envelopeVersion: exa.envelopeVersion,
    // S4 (PRO-304). Opaque jsonb (or null): the application layer parses it
    // against `sourcingChatTurnEstimateSchema`, exactly like `preview`.
    estimate: value.estimate,
    errorCode: readNullableText(value.errorCode, maximumSourceLength),
    id: readUuid(value.id),
    kind: readText(value.kind, maximumSourceLength),
    memberMessage: readNullableText(
      value.memberMessage,
      maximumDisplayTextLength,
    ),
    // Opaque jsonb (or null): the application layer parses it against
    // `sourcingChatTurnPreviewSchema`, a business contract this adapter has
    // no reason to know, exactly like the version's own `spec` field.
    preview: value.preview,
    progressDetail: readNullableText(
      value.progressDetail,
      maximumProgressDetailLength,
    ),
    progressLabel: readText(value.progressLabel, maximumSourceLength),
    // S4 (PRO-304). Opaque jsonb array (or null): the application layer
    // parses it against `sourcingChatQuestionsSchema`, exactly like `preview`.
    questions: value.questions,
    resultVersionId: readNullableUuid(value.resultVersionId),
    status: readText(value.status, maximumSourceLength),
    turnIntent: exa.turnIntent,
    // F12 (PRO-262). Opaque jsonb array the loader handed back, still to be
    // parsed against `sourcingChatWebSourcesSchema`, exactly like `preview`.
    webSources: value.webSources,
  });
}

function mapTurns(value: unknown): readonly SourcingWorkspacePortTurn[] {
  if (!Array.isArray(value)) fail();
  return Object.freeze(value.map(mapTurn));
}

function mapApproval(value: unknown): SourcingWorkspacePortApproval | null {
  if (value === null) return null;
  if (!isRecord(value) || !hasExactKeys(value, approvalKeys)) fail();
  return Object.freeze({
    // The document carries an ISO string rather than a Date: it came back
    // inside jsonb rather than as a column.
    approvedAt: readIsoDate(value.approvedAt),
    approvedByName: readNullableText(
      value.approvedByName,
      maximumMemberNameLength,
    ),
    versionId: readUuid(value.versionId),
    versionNumber: readInteger(value.versionNumber, 1, maximumVersionNumber),
  });
}

function readRequirementPassCounts(
  value: unknown,
): readonly Readonly<{ id: string; passedCount: number }>[] {
  if (!Array.isArray(value)) fail();
  return Object.freeze(
    value.map((entry) => {
      if (
        !isRecord(entry) ||
        typeof entry.id !== "string" ||
        entry.id.length === 0 ||
        entry.id.length > 64 ||
        typeof entry.passedCount !== "number" ||
        !Number.isInteger(entry.passedCount) ||
        entry.passedCount < 0
      ) {
        fail();
      }
      return Object.freeze({
        id: (entry as { id: string }).id,
        passedCount: (entry as { passedCount: number }).passedCount,
      });
    }),
  );
}

const isoDatePattern = /^\d{4}-\d{2}-\d{2}$/u;

function readNullableDateString(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== "string" || !isoDatePattern.test(value)) fail();
  return value;
}

function readNullableLineageKind(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== "string" || !lineageKindValues.has(value)) fail();
  return value;
}

function mapFindMore(
  value: unknown,
): Readonly<{ available: boolean; reason: string }> {
  if (!isRecord(value) || !hasExactKeys(value, findMoreKeys)) fail();
  return Object.freeze({
    available: readBoolean(value.available),
    reason: readText(value.reason, maximumSourceLength),
  });
}

function mapLatestRun(value: unknown): SourcingWorkspacePortLatestRun | null {
  if (value === null) return null;
  if (!isRecord(value) || !hasExactKeys(value, latestRunKeys)) fail();
  const exa = readSourcingLatestRunExaKeys(value);
  return Object.freeze({
    batchSize: readInteger(value.batchSize, 1, maximumBatchSize),
    completedAt:
      value.completedAt === null ? null : readIsoDate(value.completedAt),
    costCapMicroUsd: exa.costCapMicroUsd,
    costMicroUsd: exa.costMicroUsd,
    createdAt: readIsoDate(value.createdAt),
    creditCapMilli: readNullableInteger(
      value.creditCapMilli,
      1,
      Number.MAX_SAFE_INTEGER,
    ),
    companyCreditsUsedMilli: readInteger(
      value.companyCreditsUsedMilli,
      0,
      Number.MAX_SAFE_INTEGER,
    ),
    creditsKnown: readBoolean(value.creditsKnown),
    creditsUsedMilli: readNullableInteger(
      value.creditsUsedMilli,
      0,
      Number.MAX_SAFE_INTEGER,
    ),
    // The failure code enum is a business vocabulary the application layer
    // owns; this adapter only proves it is some non-empty string.
    failureCode: readNullableText(value.failureCode, maximumSourceLength),
    findMore: mapFindMore(value.findMore),
    hiddenCount: readNullableInteger(value.hiddenCount, 0, maximumCount),
    id: readUuid(value.id),
    lineageKind: readNullableLineageKind(value.lineageKind),
    lineageScanPoolAsOfDate: readNullableDateString(
      value.lineageScanPoolAsOfDate,
    ),
    lineageScanVersionId: readUuid(value.lineageScanVersionId),
    matchCount: readNullableInteger(value.matchCount, 0, maximumCount),
    nearMissCount: readNullableInteger(value.nearMissCount, 0, maximumCount),
    netNewCount: readInteger(value.netNewCount, 0, maximumCount),
    notRecheckedCount: readNullableInteger(
      value.notRecheckedCount,
      0,
      maximumCount,
    ),
    pageCount: readInteger(value.pageCount, 0, maximumCount),
    parentRunId: readNullableUuid(value.parentRunId),
    pendingJudgementCount: readInteger(
      value.pendingJudgementCount,
      0,
      maximumCount,
    ),
    poolTotalCount: readNullableInteger(value.poolTotalCount, 0, maximumCount),
    queryVariantCap: exa.queryVariantCap,
    recheckedCount: readNullableInteger(value.recheckedCount, 0, maximumCount),
    requestedMatchCount: readNullableInteger(
      value.requestedMatchCount,
      1,
      maximumCount,
    ),
    requirementPassCounts: readRequirementPassCounts(
      value.requirementPassCounts,
    ),
    resultMatchCount: readInteger(value.resultMatchCount, 0, maximumCount),
    resultNearMissCount: readInteger(
      value.resultNearMissCount,
      0,
      maximumCount,
    ),
    returnedCount: readInteger(value.returnedCount, 0, maximumCount),
    runNumber: readInteger(value.runNumber, 1, maximumRunNumber),
    scannedCount: readNullableInteger(value.scannedCount, 0, maximumCount),
    source: exa.source,
    status: readText(value.status, maximumSourceLength),
    stopReason: readNullableText(value.stopReason, maximumSourceLength),
    strategyVersionId: readUuid(value.strategyVersionId),
  });
}

function mapThread(value: unknown): SourcingWorkspacePortThread {
  if (!isRecord(value) || !hasExactKeys(value, threadKeys)) fail();
  return Object.freeze({
    approved: readBoolean(value.approved),
    archivedAt:
      value.archivedAt === null ? null : readIsoDate(value.archivedAt),
    archivedByName: readNullableText(
      value.archivedByName,
      maximumMemberNameLength,
    ),
    createdAt: readIsoDate(value.createdAt),
    hasActiveTurn: readBoolean(value.hasActiveTurn),
    id: readUuid(value.id),
    lastActivityAt: readIsoDate(value.lastActivityAt),
    // The lock crosses jsonb as a number; an integer past 2^53 is not one.
    lockVersion: readBigInt(value.lockVersion),
    newestRunSource: readSourcingThreadExaKeys(value).newestRunSource,
    threadNumber: readInteger(value.threadNumber, 1, maximumThreadNumber),
    title: readNullableText(value.title, maximumThreadTitleLength),
  });
}

function mapThreads(value: unknown): readonly SourcingWorkspacePortThread[] {
  if (!Array.isArray(value)) fail();
  return Object.freeze(value.map(mapThread));
}

function mapActiveRun(value: unknown): SourcingWorkspacePortActiveRun | null {
  if (value === null) return null;
  if (!isRecord(value) || !hasExactKeys(value, activeRunKeys)) fail();
  return Object.freeze({
    runId: readUuid(value.runId),
    runNumber: readInteger(value.runNumber, 1, maximumRunNumber),
    status: readText(value.status, maximumSourceLength),
    strategyId: readUuid(value.strategyId),
    threadNumber: readInteger(value.threadNumber, 1, maximumThreadNumber),
    threadTitle: readNullableText(value.threadTitle, maximumThreadTitleLength),
  });
}

export function createSourcingWorkspaceRepository(
  execute: SourcingWorkspaceQueryExecutor,
  createError: SourcingWorkspaceErrorFactory,
): SourcingWorkspacePort & SourcingAnalysisPort {
  return Object.freeze({
    applySourcingAnalysisSuggestion: async (
      command: ApplySourcingAnalysisSuggestionPortCommand,
    ): Promise<ApplySourcingAnalysisSuggestionPortResult> => {
      try {
        const actorMemberId = normalizeUuidInput(command.actorMemberId);
        const actorAuthUserId = normalizeUuidInput(command.actorAuthUserId);
        const roleId = normalizeUuidInput(command.roleId);
        const strategyId = normalizeUuidInput(command.strategyId);
        const suggestionId = normalizeUuidInput(command.suggestionId);
        const correlationId = normalizeUuidInput(command.correlationId);
        const expectedCurrentVersionId = normalizeUuidInput(
          command.expectedCurrentVersionId,
        );
        if (
          actorMemberId === null ||
          actorAuthUserId === null ||
          roleId === null ||
          strategyId === null ||
          suggestionId === null ||
          correlationId === null ||
          expectedCurrentVersionId === null ||
          command.filtersDisplayText.trim() === "" ||
          command.criteriaDisplayText.trim() === "" ||
          command.changeReason.trim() === "" ||
          command.changeReason.length > maximumChangeReasonLength
        ) {
          fail();
        }

        const rows = await execute`
          select
            applied.outcome,
            applied.strategy_id as "strategyId",
            applied.version_id as "versionId",
            applied.version_number as "versionNumber",
            applied.lock_version as "lockVersion"
          from private.apply_sourcing_analysis_suggestion(
            ${actorMemberId}::pg_catalog.uuid,
            ${actorAuthUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid,
            ${strategyId}::pg_catalog.uuid,
            ${suggestionId}::pg_catalog.uuid,
            ${command.expectedLockVersion}::pg_catalog.int8,
            ${expectedCurrentVersionId}::pg_catalog.uuid,
            ${JSON.stringify(command.spec)}::pg_catalog.jsonb,
            ${command.filtersDisplayText}::pg_catalog.text,
            ${command.criteriaDisplayText}::pg_catalog.text,
            ${command.changeReason}::pg_catalog.text,
            ${correlationId}::pg_catalog.uuid
          ) as applied
        `;
        const row = readSingleRow(rows, applyAnalysisKeys);
        return Object.freeze({
          lockVersion: readNullableBigInt(row.lockVersion),
          outcome: readMember(row.outcome, applyAnalysisOutcomes),
          strategyId: readNullableUuid(row.strategyId),
          versionId: readNullableUuid(row.versionId),
          versionNumber: readNullableInteger(
            row.versionNumber,
            1,
            maximumVersionNumber,
          ),
        });
      } catch {
        throw createError();
      }
    },

    setSourcingAnalysisSuggestionStatus: async (
      command: SetSourcingAnalysisSuggestionStatusPortCommand,
    ): Promise<SetSourcingAnalysisSuggestionStatusPortResult> => {
      try {
        const actorMemberId = normalizeUuidInput(command.actorMemberId);
        const actorAuthUserId = normalizeUuidInput(command.actorAuthUserId);
        const roleId = normalizeUuidInput(command.roleId);
        const strategyId = normalizeUuidInput(command.strategyId);
        const suggestionId = normalizeUuidInput(command.suggestionId);
        const correlationId = normalizeUuidInput(command.correlationId);
        if (
          actorMemberId === null ||
          actorAuthUserId === null ||
          roleId === null ||
          strategyId === null ||
          suggestionId === null ||
          correlationId === null ||
          (command.status !== "dismissed" && command.status !== "pending")
        ) {
          fail();
        }

        const rows = await execute`
          select
            updated.outcome,
            updated.suggestion_id as "suggestionId",
            updated.status
          from private.set_sourcing_analysis_suggestion_status(
            ${actorMemberId}::pg_catalog.uuid,
            ${actorAuthUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid,
            ${strategyId}::pg_catalog.uuid,
            ${suggestionId}::pg_catalog.uuid,
            ${command.status}::pg_catalog.text,
            ${correlationId}::pg_catalog.uuid
          ) as updated
        `;
        const row = readSingleRow(rows, analysisStatusKeys);
        return Object.freeze({
          outcome: readMember(row.outcome, analysisStatusOutcomes),
          status:
            row.status === null
              ? null
              : readMember(row.status, analysisSuggestionStatuses),
          suggestionId: readNullableUuid(row.suggestionId),
        });
      } catch {
        throw createError();
      }
    },

    loadSourcingWorkspace: async (
      actor: SourcingWorkspaceActor,
      roleId: string,
      strategyId: string | null,
    ): Promise<LoadSourcingWorkspacePortResult> => {
      try {
        const actorMemberId = normalizeUuidInput(actor.actorMemberId);
        const actorAuthUserId = normalizeUuidInput(actor.actorAuthUserId);
        const normalizedRoleId = normalizeUuidInput(roleId);
        const normalizedStrategyId =
          strategyId === null ? null : normalizeUuidInput(strategyId);
        if (actorMemberId === null || actorAuthUserId === null) fail();
        // A Role identifier that is not a UUID cannot name a Role, so the
        // caller is told the Role is absent without spending a query.
        if (normalizedRoleId === null) {
          return Object.freeze({ outcome: "role_not_found" });
        }
        // Likewise a thread identifier that is not a UUID names no thread.
        if (strategyId !== null && normalizedStrategyId === null) {
          return Object.freeze({ outcome: "thread_not_found" });
        }

        const rows = await execute`
          select
            loaded.outcome,
            loaded.role_brain_approved as "roleBrainApproved",
            loaded.strategy_id as "strategyId",
            loaded.lock_version as "lockVersion",
            loaded.current_version_id as "currentVersionId",
            loaded.latest_approved_version_id as "latestApprovedVersionId",
            loaded.current_version_json as "currentVersion",
            loaded.turns_json as "turns",
            loaded.latest_run_json as "latestRun",
            loaded.approval_json as "approval",
            loaded.run_active as "runActive",
            loaded.latest_estimate_json as "latestEstimate",
            loaded.threads_json as "threads",
            loaded.active_run_json as "activeRun"
          from private.load_sourcing_workspace_v2(
            ${actorMemberId}::pg_catalog.uuid,
            ${actorAuthUserId}::pg_catalog.uuid,
            ${normalizedRoleId}::pg_catalog.uuid,
            ${normalizedStrategyId}::pg_catalog.uuid
          ) as loaded
        `;
        const row = readSingleRow(rows, loadKeys);
        const outcome = readMember(row.outcome, loadOutcomes);
        if (outcome !== "loaded") return Object.freeze({ outcome });
        return Object.freeze({
          activeRun: mapActiveRun(row.activeRun),
          approval: mapApproval(row.approval),
          currentVersion: mapVersion(row.currentVersion),
          currentVersionId: readNullableUuid(row.currentVersionId),
          latestApprovedVersionId: readNullableUuid(
            row.latestApprovedVersionId,
          ),
          // S4 (PRO-304). Opaque jsonb (or null): the application layer
          // parses it against `sourcingChatTurnEstimateSchema`, exactly like
          // each turn's own `estimate`.
          latestEstimate: row.latestEstimate,
          latestRun: mapLatestRun(row.latestRun),
          lockVersion: readNullableBigInt(row.lockVersion),
          outcome,
          roleBrainApproved: readBoolean(row.roleBrainApproved),
          runActive: readBoolean(row.runActive),
          strategyId: readNullableUuid(row.strategyId),
          threads: mapThreads(row.threads),
          turns: mapTurns(row.turns),
        });
      } catch {
        throw createError();
      }
    },

    saveSourcingStrategyEdit: async (
      command: SaveSourcingStrategyEditPortCommand,
    ): Promise<SaveSourcingStrategyEditPortResult> => {
      try {
        const actorMemberId = normalizeUuidInput(command.actorMemberId);
        const actorAuthUserId = normalizeUuidInput(command.actorAuthUserId);
        const roleId = normalizeUuidInput(command.roleId);
        const strategyId = normalizeUuidInput(command.strategyId);
        const correlationId = normalizeUuidInput(command.correlationId);
        const expectedCurrentVersionId =
          command.expectedCurrentVersionId === null
            ? null
            : normalizeUuidInput(command.expectedCurrentVersionId);
        if (
          actorMemberId === null ||
          actorAuthUserId === null ||
          roleId === null ||
          strategyId === null ||
          correlationId === null ||
          (command.expectedCurrentVersionId !== null &&
            expectedCurrentVersionId === null) ||
          command.idempotencyKey.trim() === "" ||
          command.idempotencyKey.length > maximumIdempotencyKeyLength ||
          command.filtersDisplayText.trim() === "" ||
          command.criteriaDisplayText.trim() === "" ||
          command.changeReason.trim() === ""
        ) {
          fail();
        }

        const specJson = JSON.stringify(command.spec);

        const rows = await execute`
          select
            saved.outcome,
            saved.strategy_id as "strategyId",
            saved.version_id as "versionId",
            saved.version_number as "versionNumber",
            saved.lock_version as "lockVersion"
          from private.save_sourcing_strategy_edit(
            ${actorMemberId}::pg_catalog.uuid,
            ${actorAuthUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid,
            ${command.expectedLockVersion}::pg_catalog.int8,
            ${expectedCurrentVersionId}::pg_catalog.uuid,
            ${specJson}::pg_catalog.jsonb,
            ${command.filtersDisplayText}::pg_catalog.text,
            ${command.criteriaDisplayText}::pg_catalog.text,
            ${command.changeReason}::pg_catalog.text,
            ${command.idempotencyKey}::pg_catalog.text,
            ${correlationId}::pg_catalog.uuid,
            ${strategyId}::pg_catalog.uuid
          ) as saved
        `;
        const row = readSingleRow(rows, saveKeys);
        return Object.freeze({
          lockVersion: readNullableBigInt(row.lockVersion),
          outcome: readMember(row.outcome, saveOutcomes),
          strategyId: readNullableUuid(row.strategyId),
          versionId: readNullableUuid(row.versionId),
          versionNumber: readNullableInteger(
            row.versionNumber,
            1,
            maximumVersionNumber,
          ),
        });
      } catch {
        throw createError();
      }
    },

    saveSourcingChecklistTuning: async (
      command: SaveSourcingChecklistTuningPortCommand,
    ): Promise<SaveSourcingChecklistTuningPortResult> => {
      try {
        const actorMemberId = normalizeUuidInput(command.actorMemberId);
        const actorAuthUserId = normalizeUuidInput(command.actorAuthUserId);
        const roleId = normalizeUuidInput(command.roleId);
        const strategyId = normalizeUuidInput(command.strategyId);
        const correlationId = normalizeUuidInput(command.correlationId);
        const expectedCurrentVersionId =
          command.expectedCurrentVersionId === null
            ? null
            : normalizeUuidInput(command.expectedCurrentVersionId);
        if (
          actorMemberId === null ||
          actorAuthUserId === null ||
          roleId === null ||
          strategyId === null ||
          correlationId === null ||
          (command.expectedCurrentVersionId !== null &&
            expectedCurrentVersionId === null) ||
          command.idempotencyKey.trim() === "" ||
          command.idempotencyKey.length > maximumIdempotencyKeyLength ||
          command.filtersDisplayText.trim() === "" ||
          command.criteriaDisplayText.trim() === "" ||
          command.changeReason.trim() === ""
        ) {
          fail();
        }

        const specJson = JSON.stringify(command.spec);

        const rows = await execute`
          select
            saved.outcome,
            saved.strategy_id as "strategyId",
            saved.version_id as "versionId",
            saved.version_number as "versionNumber",
            saved.lock_version as "lockVersion",
            saved.rescore_run_id as "rescoreRunId",
            saved.rescore_job_id as "rescoreJobId"
          from private.save_sourcing_checklist_tuning(
            ${actorMemberId}::pg_catalog.uuid,
            ${actorAuthUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid,
            ${command.expectedLockVersion}::pg_catalog.int8,
            ${expectedCurrentVersionId}::pg_catalog.uuid,
            ${specJson}::pg_catalog.jsonb,
            ${command.filtersDisplayText}::pg_catalog.text,
            ${command.criteriaDisplayText}::pg_catalog.text,
            ${command.changeReason}::pg_catalog.text,
            ${command.idempotencyKey}::pg_catalog.text,
            ${correlationId}::pg_catalog.uuid,
            ${strategyId}::pg_catalog.uuid
          ) as saved
        `;
        const row = readSingleRow(rows, checklistTuningSaveKeys);
        return Object.freeze({
          lockVersion: readNullableBigInt(row.lockVersion),
          outcome: readMember(row.outcome, checklistTuningSaveOutcomes),
          rescoreJobId: readNullableUuid(row.rescoreJobId),
          rescoreRunId: readNullableUuid(row.rescoreRunId),
          strategyId: readNullableUuid(row.strategyId),
          versionId: readNullableUuid(row.versionId),
          versionNumber: readNullableInteger(
            row.versionNumber,
            1,
            maximumVersionNumber,
          ),
        });
      } catch {
        throw createError();
      }
    },

    setSourcingStrategyApproval: async (
      command: SetSourcingStrategyApprovalPortCommand,
    ): Promise<SetSourcingStrategyApprovalPortResult> => {
      try {
        const actorMemberId = normalizeUuidInput(command.actorMemberId);
        const actorAuthUserId = normalizeUuidInput(command.actorAuthUserId);
        const roleId = normalizeUuidInput(command.roleId);
        const strategyId = normalizeUuidInput(command.strategyId);
        const correlationId = normalizeUuidInput(command.correlationId);
        const expectedCurrentVersionId = normalizeUuidInput(
          command.expectedCurrentVersionId,
        );
        if (
          actorMemberId === null ||
          actorAuthUserId === null ||
          roleId === null ||
          strategyId === null ||
          correlationId === null ||
          expectedCurrentVersionId === null
        ) {
          fail();
        }

        const rows = await execute`
          select
            approval.outcome,
            approval.strategy_id as "strategyId",
            approval.lock_version as "lockVersion",
            approval.latest_approved_version_id as "latestApprovedVersionId"
          from private.set_sourcing_strategy_approval(
            ${actorMemberId}::pg_catalog.uuid,
            ${actorAuthUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid,
            ${command.expectedLockVersion}::pg_catalog.int8,
            ${expectedCurrentVersionId}::pg_catalog.uuid,
            ${command.approved}::pg_catalog.bool,
            ${correlationId}::pg_catalog.uuid,
            ${strategyId}::pg_catalog.uuid
          ) as approval
        `;
        const row = readSingleRow(rows, approvalSaveKeys);
        return Object.freeze({
          latestApprovedVersionId: readNullableUuid(
            row.latestApprovedVersionId,
          ),
          lockVersion: readNullableBigInt(row.lockVersion),
          outcome: readMember(row.outcome, approvalOutcomes),
          strategyId: readNullableUuid(row.strategyId),
        });
      } catch {
        throw createError();
      }
    },

    createSourcingChatThread: async (
      command: CreateSourcingChatThreadPortCommand,
    ): Promise<CreateSourcingChatThreadPortResult> => {
      try {
        const actorMemberId = normalizeUuidInput(command.actorMemberId);
        const actorAuthUserId = normalizeUuidInput(command.actorAuthUserId);
        const roleId = normalizeUuidInput(command.roleId);
        const correlationId = normalizeUuidInput(command.correlationId);
        if (
          actorMemberId === null ||
          actorAuthUserId === null ||
          roleId === null ||
          correlationId === null ||
          command.idempotencyKey.trim() === "" ||
          command.idempotencyKey.length > maximumIdempotencyKeyLength
        ) {
          fail();
        }

        const rows = await execute`
          select
            created.outcome,
            created.strategy_id as "strategyId",
            created.thread_number as "threadNumber",
            created.lock_version as "lockVersion",
            created.was_replayed as "wasReplayed"
          from private.create_sourcing_chat_thread(
            ${actorMemberId}::pg_catalog.uuid,
            ${actorAuthUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid,
            ${command.idempotencyKey}::pg_catalog.text,
            ${correlationId}::pg_catalog.uuid
          ) as created
        `;
        const row = readSingleRow(rows, createThreadKeys);
        const outcome = readMember(row.outcome, createThreadOutcomes);
        const strategyId = readNullableUuid(row.strategyId);
        const threadNumber = readNullableInteger(
          row.threadNumber,
          1,
          maximumThreadNumber,
        );
        const lockVersion = readNullableBigInt(row.lockVersion);
        const wasReplayed = readBoolean(row.wasReplayed);
        // The thread is named exactly when the door wrote or replayed one.
        const named = outcome === "created" || outcome === "replayed";
        if (
          named !==
            (strategyId !== null &&
              threadNumber !== null &&
              lockVersion !== null) ||
          wasReplayed !== (outcome === "replayed")
        ) {
          fail();
        }
        return Object.freeze({
          lockVersion,
          outcome,
          strategyId,
          threadNumber,
        });
      } catch {
        throw createError();
      }
    },

    renameSourcingChatThread: async (
      command: RenameSourcingChatThreadPortCommand,
    ): Promise<RenameSourcingChatThreadPortResult> => {
      try {
        const actorMemberId = normalizeUuidInput(command.actorMemberId);
        const actorAuthUserId = normalizeUuidInput(command.actorAuthUserId);
        const roleId = normalizeUuidInput(command.roleId);
        const strategyId = normalizeUuidInput(command.strategyId);
        const correlationId = normalizeUuidInput(command.correlationId);
        if (
          actorMemberId === null ||
          actorAuthUserId === null ||
          roleId === null ||
          strategyId === null ||
          correlationId === null ||
          command.expectedLockVersion < BigInt(0)
        ) {
          fail();
        }

        const rows = await execute`
          select
            renamed.outcome,
            renamed.strategy_id as "strategyId",
            renamed.title,
            renamed.lock_version as "lockVersion"
          from private.rename_sourcing_chat_thread(
            ${actorMemberId}::pg_catalog.uuid,
            ${actorAuthUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid,
            ${strategyId}::pg_catalog.uuid,
            ${command.expectedLockVersion}::pg_catalog.int8,
            ${command.title}::pg_catalog.text,
            ${correlationId}::pg_catalog.uuid
          ) as renamed
        `;
        const row = readSingleRow(rows, renameThreadKeys);
        return Object.freeze({
          lockVersion: readNullableBigInt(row.lockVersion),
          outcome: readMember(row.outcome, renameThreadOutcomes),
          strategyId: readNullableUuid(row.strategyId),
          title: readNullableText(row.title, maximumThreadTitleLength),
        });
      } catch {
        throw createError();
      }
    },

    archiveSourcingChatThread: async (
      command: ArchiveSourcingChatThreadPortCommand,
    ): Promise<ArchiveSourcingChatThreadPortResult> => {
      try {
        const actorMemberId = normalizeUuidInput(command.actorMemberId);
        const actorAuthUserId = normalizeUuidInput(command.actorAuthUserId);
        const roleId = normalizeUuidInput(command.roleId);
        const strategyId = normalizeUuidInput(command.strategyId);
        const correlationId = normalizeUuidInput(command.correlationId);
        if (
          actorMemberId === null ||
          actorAuthUserId === null ||
          roleId === null ||
          strategyId === null ||
          correlationId === null
        ) {
          fail();
        }

        const rows = await execute`
          select
            archived.outcome,
            archived.strategy_id as "strategyId",
            archived.lock_version as "lockVersion",
            archived.archived_at as "archivedAt"
          from private.archive_sourcing_chat_thread(
            ${actorMemberId}::pg_catalog.uuid,
            ${actorAuthUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid,
            ${strategyId}::pg_catalog.uuid,
            ${correlationId}::pg_catalog.uuid
          ) as archived
        `;
        const row = readSingleRow(rows, archiveThreadKeys);
        const archivedAt = row.archivedAt;
        if (
          archivedAt !== null &&
          (!(archivedAt instanceof Date) || Number.isNaN(archivedAt.getTime()))
        ) {
          fail();
        }
        return Object.freeze({
          archivedAt: archivedAt as Date | null,
          lockVersion: readNullableBigInt(row.lockVersion),
          outcome: readMember(row.outcome, archiveThreadOutcomes),
          strategyId: readNullableUuid(row.strategyId),
        });
      } catch {
        throw createError();
      }
    },

    restoreSourcingChatThread: async (
      command: RestoreSourcingChatThreadPortCommand,
    ): Promise<RestoreSourcingChatThreadPortResult> => {
      try {
        const actorMemberId = normalizeUuidInput(command.actorMemberId);
        const actorAuthUserId = normalizeUuidInput(command.actorAuthUserId);
        const roleId = normalizeUuidInput(command.roleId);
        const strategyId = normalizeUuidInput(command.strategyId);
        const correlationId = normalizeUuidInput(command.correlationId);
        if (
          actorMemberId === null ||
          actorAuthUserId === null ||
          roleId === null ||
          strategyId === null ||
          correlationId === null
        ) {
          fail();
        }

        const rows = await execute`
          select
            restored.outcome,
            restored.strategy_id as "strategyId",
            restored.lock_version as "lockVersion"
          from private.restore_sourcing_chat_thread(
            ${actorMemberId}::pg_catalog.uuid,
            ${actorAuthUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid,
            ${strategyId}::pg_catalog.uuid,
            ${correlationId}::pg_catalog.uuid
          ) as restored
        `;
        const row = readSingleRow(rows, restoreThreadKeys);
        return Object.freeze({
          lockVersion: readNullableBigInt(row.lockVersion),
          outcome: readMember(row.outcome, restoreThreadOutcomes),
          strategyId: readNullableUuid(row.strategyId),
        });
      } catch {
        throw createError();
      }
    },
  });
}
