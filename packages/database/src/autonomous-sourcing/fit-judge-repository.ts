import type {
  AutonomousSourcingFitJudgeCandidate,
  AutonomousSourcingFitJudgePendingBatch,
  AutonomousSourcingFitJudgePersona,
  AutonomousSourcingFitJudgementSettleRow,
  AutonomousSourcingFitJudgeWorkerPort,
  BeginAutonomousSourcingFitJudgementCommand,
  BeginAutonomousSourcingFitJudgementPortResult,
  CloseAutonomousSourcingFitJudgeStagePortResult,
  LoadAutonomousSourcingFitJudgeExamplesPortResult,
  LoadAutonomousSourcingFitJudgeStagePortResult,
  PinAutonomousSourcingFitJudgePromptPortResult,
  PlanAutonomousSourcingFitJudgementsPortResult,
  SettleAutonomousSourcingFitJudgementCommand,
  SettleAutonomousSourcingFitJudgementPortResult,
} from "@provena/application";
import {
  autonomousSourcingFitBases,
  autonomousSourcingFitConfidences,
  autonomousSourcingFitJudgeBeginOutcomes,
  autonomousSourcingFitJudgeCloseOutcomes,
  autonomousSourcingFitJudgeInvalidReasons,
  autonomousSourcingFitJudgePinOutcomes,
  autonomousSourcingFitJudgePlanOutcomes,
  autonomousSourcingFitJudgeSettleKinds,
  autonomousSourcingFitJudgeSettleOutcomes,
  autonomousSourcingFitJudgeStageOutcomes,
  autonomousSourcingFitRejectionCodes,
  autonomousSourcingFitRejectionSections,
  autonomousSourcingLearningExamplesCeiling,
  autonomousSourcingPersonaEmployments,
  autonomousSourcingReadings,
  autonomousSourcingReviewDecisions,
  autonomousSourcingReviewReasonCodes,
  autonomousSourcingRolePersonaEducationLevels,
  autonomousSourcingSeniorityFits,
  autonomousSourcingVerdicts,
  isAutonomousSourcingBrief,
  isValidRoleBrainSeniorityBand,
  roleBrainSeniorityLevels,
  type AutonomousSourcingBrief,
  type RoleBrainSeniorityBand,
} from "@provena/domain";

import {
  fail,
  isRecord,
  normalizeUuidInput,
  readInteger,
  readMember,
  readNonEmptyString,
  readNullableMember,
  readNullableUuid,
  readRecord,
  readSingleRow,
  readUuid,
} from "../triage-repository-values.ts";

export type AutonomousSourcingFitJudgeQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

/*
 * Every answer is read with exact keys and closed vocabularies, so a database revision this adapter
 * was not written for is refused instead of half-read. Identifiers are normalized before any query,
 * and nothing here logs or echoes a row: a profile, a brief and a quote are free text. This package
 * does not import `@provena/contracts`, so the rows sent to the settle door are built by strict
 * writers of their own, which send exactly the keys the door reads and no other.
 */

const maximumCandidates = 1_000;
const maximumPending = 1_000;
const maximumListText = 1_000;
const maximumTitles = 50;
const maximumCostMicroUsd = 1_000_000_000_000;
const maximumTokenCount = 2_000_000_000;
const maximumRejections = 200;
const reasoningEfforts = ["minimal", "low", "medium", "high"] as const;

const providerFailureCodes = [
  "configuration_unavailable",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_permission_denied",
  "provider_rate_limited",
  "provider_refused",
  "provider_timeout",
  "provider_unavailable",
  "provider_unknown_failure",
] as const;
const unavailableCodes = [
  "configuration_unavailable",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_permission_denied",
] as const;
const batchStatuses = ["queued", "claimed", "persisted", "failed"] as const;

const pinKeys = ["outcome", "promptVersionId"] as const;
const stageKeys = [
  "outcome",
  "planned",
  "judgedLimit",
  "candidatesJson",
  "pendingJson",
] as const;
const candidateKeys = ["resultId", "order", "currentTitle", "titles"] as const;
const pendingKeys = [
  "batchId",
  "batchIndex",
  "attemptCount",
  "resultId",
] as const;
const planKeys = ["outcome", "plannedCount", "waitingCount"] as const;
export const beginKeys = [
  "outcome",
  "batchClaimToken",
  "aiRunId",
  "attemptNumber",
  "turn",
  "promptVersionId",
  "model",
  "promptTemplate",
  "outputSchemaJson",
  "reasoningEffort",
  "projectionVersion",
  "briefId",
  "briefJson",
  "personaVersionId",
  "personaJson",
  "learningsVersionId",
  "learningsJson",
  "examplesJson",
  "seniorityBandJson",
  "resultId",
  "profileSnapshotId",
  "profileJson",
] as const;
const personaKeys = [
  "titles",
  "sourceCompanies",
  "employment",
  "pastEmployers",
  "locations",
  "experienceYears",
  "minTenureMonths",
  "educationLevel",
] as const;
const settleKeys = [
  "outcome",
  "judgedCount",
  "queuedCount",
  "hiddenCount",
  "invalidCount",
  "notJudgedCount",
  "batchStatus",
] as const;
const closeKeys = ["outcome", "notReachedCount"] as const;
const exampleOutcomes = [
  "loaded",
  "stale",
  "not_found",
  "invalid_request",
] as const;
const exampleKeys = ["outcome", "examplesJson"] as const;
const exampleRowKeys = ["outcome", "rejectReasons", "profileJson"] as const;

const beginRefusals = autonomousSourcingFitJudgeBeginOutcomes.filter(
  (outcome) => outcome !== "admitted",
) as readonly Exclude<
  BeginAutonomousSourcingFitJudgementPortResult["outcome"],
  "admitted"
>[];

function requireUuid(value: string): string {
  const normalized = normalizeUuidInput(value);
  if (normalized === null) throw new Error();
  return normalized;
}

function requireCount(value: unknown, maximum: number): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 0 ||
    value > maximum
  ) {
    throw new Error();
  }
  return value;
}

function requireMember<T extends string>(
  value: unknown,
  allowed: readonly T[],
): T {
  if (
    typeof value !== "string" ||
    !(allowed as readonly string[]).includes(value)
  ) {
    throw new Error();
  }
  return value as T;
}

function readTextList(value: unknown, maximumItemCount: number): string[] {
  if (!Array.isArray(value) || value.length > maximumItemCount) fail();
  return value.map((entry: unknown) => {
    if (
      typeof entry !== "string" ||
      entry.length === 0 ||
      entry.length > maximumListText
    ) {
      fail();
    }
    return entry;
  });
}

function readPin(
  row: Readonly<Record<string, unknown>>,
): PinAutonomousSourcingFitJudgePromptPortResult {
  const outcome = readMember(
    row.outcome,
    autonomousSourcingFitJudgePinOutcomes,
  );
  if (outcome === "pinned" || outcome === "replayed") {
    return Object.freeze({
      outcome,
      promptVersionId: readUuid(row.promptVersionId),
    });
  }
  if (row.promptVersionId !== null) fail();
  return Object.freeze({ outcome });
}

function readCandidate(entry: unknown): AutonomousSourcingFitJudgeCandidate {
  const record = readRecord(entry, candidateKeys);
  const currentTitle = record.currentTitle;
  if (
    currentTitle !== null &&
    (typeof currentTitle !== "string" ||
      currentTitle.length === 0 ||
      currentTitle.length > 300)
  ) {
    fail();
  }
  return Object.freeze({
    currentTitle: currentTitle as string | null,
    order: readInteger(record.order, 1, maximumCandidates),
    resultId: readUuid(record.resultId),
    titles: Object.freeze(readTextList(record.titles, maximumTitles)),
  });
}

function readPending(entry: unknown): AutonomousSourcingFitJudgePendingBatch {
  const record = readRecord(entry, pendingKeys);
  return Object.freeze({
    attemptCount: readInteger(record.attemptCount, 0, 1),
    batchId: readUuid(record.batchId),
    batchIndex: readInteger(record.batchIndex, 0, maximumPending),
    resultId: readUuid(record.resultId),
  });
}

function readStage(
  row: Readonly<Record<string, unknown>>,
): LoadAutonomousSourcingFitJudgeStagePortResult {
  const outcome = readMember(
    row.outcome,
    autonomousSourcingFitJudgeStageOutcomes,
  );
  if (outcome !== "loaded") {
    for (const key of stageKeys) {
      if (key !== "outcome" && row[key] !== null) fail();
    }
    return Object.freeze({ outcome });
  }
  if (
    typeof row.planned !== "boolean" ||
    !Array.isArray(row.candidatesJson) ||
    row.candidatesJson.length > maximumCandidates ||
    !Array.isArray(row.pendingJson) ||
    row.pendingJson.length > maximumPending
  ) {
    fail();
  }
  const candidates = row.candidatesJson.map(readCandidate);
  const pending = row.pendingJson.map(readPending);
  // A plan is made once: before it only candidates are listed, after it only batches are.
  if (row.planned ? candidates.length > 0 : pending.length > 0) fail();
  return Object.freeze({
    candidates: Object.freeze(candidates),
    limit: readInteger(row.judgedLimit, 1, 1_000),
    outcome,
    pending: Object.freeze(pending),
    planned: row.planned,
  });
}

function readPlan(
  row: Readonly<Record<string, unknown>>,
): PlanAutonomousSourcingFitJudgementsPortResult {
  const outcome = readMember(
    row.outcome,
    autonomousSourcingFitJudgePlanOutcomes,
  );
  if (outcome === "planned" || outcome === "replayed") {
    return Object.freeze({
      outcome,
      plannedCount: readInteger(row.plannedCount, 0, maximumCandidates),
      waitingCount: readInteger(row.waitingCount, 0, maximumCandidates),
    });
  }
  if (row.plannedCount !== null || row.waitingCount !== null) fail();
  return Object.freeze({ outcome });
}

/**
 * Null for a Role Brain version with no band, and otherwise a band the domain's exact validator
 * accepts: all four fields, nothing else, levels on the ladder and years in order.
 */
function readBand(value: unknown): RoleBrainSeniorityBand | null {
  if (value === null) return null;
  if (!isValidRoleBrainSeniorityBand(value)) fail();
  return Object.freeze({
    levelMax: value.levelMax,
    levelMin: value.levelMin,
    yearsMax: value.yearsMax,
    yearsMin: value.yearsMin,
  });
}

function readPersona(value: unknown): AutonomousSourcingFitJudgePersona {
  const record = readRecord(value, personaKeys);
  const years = readRecord(record.experienceYears, ["min", "max"]);
  const max = years.max === null ? null : readInteger(years.max, 0, 100);
  const min = readInteger(years.min, 0, 100);
  if (max !== null && max < min) fail();
  return Object.freeze({
    educationLevel: readMember(
      record.educationLevel,
      autonomousSourcingRolePersonaEducationLevels,
    ),
    employment: readMember(
      record.employment,
      autonomousSourcingPersonaEmployments,
    ),
    experienceYears: Object.freeze({ max, min }),
    locations: Object.freeze(readTextList(record.locations, maximumTitles)),
    minTenureMonths: readInteger(record.minTenureMonths, 0, 1_200),
    pastEmployers: Object.freeze(
      readTextList(record.pastEmployers, maximumTitles),
    ),
    sourceCompanies: Object.freeze(
      readTextList(record.sourceCompanies, maximumTitles),
    ),
    titles: Object.freeze(readTextList(record.titles, maximumTitles)),
  });
}

function readBrief(value: unknown): AutonomousSourcingBrief {
  if (!isAutonomousSourcingBrief(value)) fail();
  return value;
}

export function readBegin(
  row: Readonly<Record<string, unknown>>,
): BeginAutonomousSourcingFitJudgementPortResult {
  if (row.outcome !== "admitted") {
    const outcome = readMember(row.outcome, beginRefusals);
    for (const key of beginKeys) {
      if (key !== "outcome" && row[key] !== null) fail();
    }
    return Object.freeze({ outcome });
  }
  const schema = row.outputSchemaJson;
  if (!isRecord(schema)) fail();
  const profile = row.profileJson;
  if (!isRecord(profile)) fail();
  // A fit judgement never carries an example before a later ticket fills them.
  if (!Array.isArray(row.examplesJson) || row.examplesJson.length > 0) fail();
  const lines = readTextLines(row.learningsJson);
  const learningsVersionId = readNullableUuid(row.learningsVersionId);
  if (learningsVersionId === null && lines.length > 0) fail();
  const personaVersionId = readNullableUuid(row.personaVersionId);
  if ((personaVersionId === null) !== (row.personaJson === null)) fail();
  return Object.freeze({
    aiRunId: readUuid(row.aiRunId),
    attemptNumber: readInteger(row.attemptNumber, 1, 2),
    batchClaimToken: readUuid(row.batchClaimToken),
    brief: readBrief(row.briefJson),
    briefId: readUuid(row.briefId),
    examples: Object.freeze([]),
    jsonSchema: schema,
    learnings: Object.freeze(lines),
    learningsVersionId,
    model: readNonEmptyString(row.model),
    outcome: "admitted" as const,
    persona: row.personaJson === null ? null : readPersona(row.personaJson),
    personaVersionId,
    projectionVersion: readInteger(row.projectionVersion, 1, 32_767),
    promptTemplate: readNonEmptyString(row.promptTemplate),
    promptVersionId: readUuid(row.promptVersionId),
    reasoningEffort: readNullableMember(row.reasoningEffort, reasoningEfforts),
    row: Object.freeze({
      profileJson: profile,
      profileSnapshotId: readUuid(row.profileSnapshotId),
      resultId: readUuid(row.resultId),
    }),
    seniorityBand: readBand(row.seniorityBandJson),
    turn: readInteger(row.turn, 1, 2) as 1 | 2,
  });
}

/**
 * What the examples door answers: the decisions the fit judge may learn from, each as the outcome, the
 * reasons the Member picked for a rejection and the profile as stored, which the application projects to
 * the judge's blind form. An approval carries no reason, and nothing else is accepted.
 */
function readExamples(
  row: Readonly<Record<string, unknown>>,
): LoadAutonomousSourcingFitJudgeExamplesPortResult {
  const outcome = readMember(row.outcome, exampleOutcomes);
  if (outcome !== "loaded") {
    if (row.examplesJson !== null) fail();
    return Object.freeze({ outcome });
  }
  const list = row.examplesJson;
  if (
    !Array.isArray(list) ||
    list.length > autonomousSourcingLearningExamplesCeiling
  ) {
    fail();
  }
  return Object.freeze({
    examples: Object.freeze(
      list.map((entry: unknown) => {
        const example = readRecord(entry, exampleRowKeys);
        const decision = readMember(
          example.outcome,
          autonomousSourcingReviewDecisions,
        );
        const reasons = example.rejectReasons;
        if (
          !Array.isArray(reasons) ||
          reasons.length > autonomousSourcingReviewReasonCodes.length ||
          (decision === "approved" && reasons.length > 0) ||
          !isRecord(example.profileJson)
        ) {
          fail();
        }
        const codes = reasons.map((code: unknown) =>
          readMember(code, autonomousSourcingReviewReasonCodes),
        );
        if (new Set(codes).size !== codes.length) fail();
        return Object.freeze({
          outcome: decision,
          profileJson: example.profileJson,
          rejectReasons: Object.freeze(codes),
        });
      }),
    ),
    outcome,
  });
}

/** The lessons' lines in order, at most the ceiling the lessons keep. */
function readTextLines(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 50) fail();
  return value.map((line: unknown) => {
    if (typeof line !== "string" || line.length > 1_000) fail();
    return line;
  });
}

function readSettle(
  row: Readonly<Record<string, unknown>>,
): SettleAutonomousSourcingFitJudgementPortResult {
  const outcome = readMember(
    row.outcome,
    autonomousSourcingFitJudgeSettleOutcomes,
  );
  if (outcome !== "settled" && outcome !== "replayed") {
    for (const key of settleKeys) {
      if (key !== "outcome" && row[key] !== null) fail();
    }
    return Object.freeze({ outcome });
  }
  const judgedCount = readInteger(row.judgedCount, 0, 1);
  const queuedCount = readInteger(row.queuedCount, 0, 1);
  const hiddenCount = readInteger(row.hiddenCount, 0, 1);
  const invalidCount = readInteger(row.invalidCount, 0, 1);
  const notJudgedCount = readInteger(row.notJudgedCount, 0, 1);
  // One result per batch: a judgement is queued or hidden, and an invalid answer is neither.
  if (queuedCount + hiddenCount !== judgedCount) fail();
  return Object.freeze({
    batchStatus: readMember(row.batchStatus, batchStatuses),
    hiddenCount,
    invalidCount,
    judgedCount,
    notJudgedCount,
    outcome,
    queuedCount,
  });
}

function readClose(
  row: Readonly<Record<string, unknown>>,
): CloseAutonomousSourcingFitJudgeStagePortResult {
  const outcome = readMember(
    row.outcome,
    autonomousSourcingFitJudgeCloseOutcomes,
  );
  if (outcome === "closed" || outcome === "replayed") {
    const notReachedCount = readInteger(row.notReachedCount, 0, maximumPending);
    if ((outcome === "closed") !== notReachedCount > 0) fail();
    return Object.freeze({ notReachedCount, outcome });
  }
  if (row.notReachedCount !== null) fail();
  return Object.freeze({ outcome });
}

function quotes(value: readonly string[], minimum: number): string[] {
  if (
    !Array.isArray(value) ||
    value.length < minimum ||
    value.length > 3 ||
    value.some(
      (quote) =>
        typeof quote !== "string" || quote.length < 1 || quote.length > 300,
    )
  ) {
    throw new Error();
  }
  return [...value];
}

function requireText(value: unknown): string {
  if (typeof value !== "string") throw new Error();
  return value;
}

function key(value: unknown): string {
  if (typeof value !== "string" || value.length < 1 || value.length > 200) {
    throw new Error();
  }
  return value;
}

/** The row the settle door reads: exactly its keys, in a fixed shape, from the command's values. */
function requireRow(
  row: AutonomousSourcingFitJudgementSettleRow,
): Readonly<Record<string, unknown>> {
  const turns = requireCount(row.turns, 2);
  if (turns < 1) throw new Error();
  if (row.status === "invalid") {
    return {
      invalidReason: requireMember(
        row.invalidReason,
        autonomousSourcingFitJudgeInvalidReasons,
      ),
      resultId: requireUuid(row.resultId),
      status: "invalid",
      turns,
    };
  }
  if (row.status !== "judged") throw new Error();
  return {
    antiPatternHits: row.antiPatternHits.map((hit) => ({
      key: key(hit.key),
      quotes: quotes(hit.quotes, 1),
    })),
    confidence: requireMember(row.confidence, autonomousSourcingFitConfidences),
    fitRank: requireCount(row.fitRank, 20),
    modelVerdict: requireMember(row.modelVerdict, autonomousSourcingVerdicts),
    mustHaves: row.mustHaves.map((reading) => ({
      basis: requireMember(reading.basis, autonomousSourcingFitBases),
      inference:
        reading.inference === null ? null : requireText(reading.inference),
      key: key(reading.key),
      modelReading: requireMember(
        reading.modelReading,
        autonomousSourcingReadings,
      ),
      quotes: quotes(reading.quotes, 0),
      reading: requireMember(reading.reading, autonomousSourcingReadings),
    })),
    niceToHaves: row.niceToHaves.map((reading) => ({
      key: key(reading.key),
      modelReading: requireMember(
        reading.modelReading,
        autonomousSourcingReadings,
      ),
      quotes: quotes(reading.quotes, 0),
      reading: requireMember(reading.reading, autonomousSourcingReadings),
    })),
    reason: requireText(row.reason),
    resultId: requireUuid(row.resultId),
    seniorityFit:
      row.seniorityFit === null
        ? null
        : requireMember(row.seniorityFit, autonomousSourcingSeniorityFits),
    seniorityLevel:
      row.seniorityLevel === null
        ? null
        : requireMember(row.seniorityLevel, roleBrainSeniorityLevels),
    status: "judged",
    stillToCheck: requireText(row.stillToCheck),
    turns,
    verdict: requireMember(row.verdict, autonomousSourcingVerdicts),
  };
}

function settleOperands(command: SettleAutonomousSourcingFitJudgementCommand) {
  const kind = requireMember(
    command.kind,
    autonomousSourcingFitJudgeSettleKinds,
  );
  // A row goes with an answer, rejections with a repair request and a provider code with a failure,
  // so the door never has to guess which one a caller meant.
  if ((command.row !== null) !== (kind === "answered")) throw new Error();
  if ((command.repairRejections !== null) !== (kind === "repair_requested")) {
    throw new Error();
  }
  const errorCode =
    command.errorCode === null
      ? null
      : requireMember(
          command.errorCode,
          kind === "judge_unavailable"
            ? unavailableCodes
            : providerFailureCodes,
        );
  if (
    (errorCode !== null) !==
    (kind === "provider_failed" || kind === "judge_unavailable")
  ) {
    throw new Error();
  }
  const rejections =
    command.repairRejections === null
      ? null
      : command.repairRejections.map((rejection) => ({
          code: requireMember(
            rejection.code,
            autonomousSourcingFitRejectionCodes,
          ),
          id: rejection.id === null ? null : key(rejection.id),
          quote:
            rejection.quote === null ? null : requireCount(rejection.quote, 3),
          section: requireMember(
            rejection.section,
            autonomousSourcingFitRejectionSections,
          ),
        }));
  if (
    rejections !== null &&
    (rejections.length < 1 || rejections.length > maximumRejections)
  ) {
    throw new Error();
  }
  const cost = command.cost;
  const costStatus = requireMember(cost.status, [
    "calculated",
    "unpriced",
    "unknown",
  ] as const);
  return {
    aiRunId: requireUuid(command.aiRunId),
    batchClaimToken: requireUuid(command.batchClaimToken),
    batchId: requireUuid(command.batchId),
    costMicroUsd:
      cost.status === "calculated"
        ? requireCount(cost.costMicroUsd, maximumCostMicroUsd)
        : null,
    costStatus,
    errorCode,
    inputTokenCount: requireCount(command.inputTokenCount, maximumTokenCount),
    kind,
    outputTokenCount: requireCount(command.outputTokenCount, maximumTokenCount),
    rejectionsJson: rejections === null ? null : JSON.stringify(rejections),
    rowJson:
      command.row === null ? null : JSON.stringify(requireRow(command.row)),
  };
}

/**
 * The worker doors of the fit judge: pin the prompt, read the stage, save the plan, admit a call,
 * settle it and close the stage. The claim token a step holds is passed in and not kept here.
 */
export function createAutonomousSourcingFitJudgeRepository(
  execute: AutonomousSourcingFitJudgeQueryExecutor,
  createError: () => Error,
): AutonomousSourcingFitJudgeWorkerPort {
  const run = async <T>(operation: () => Promise<T>): Promise<T> => {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  };

  return Object.freeze({
    beginAutonomousSourcingFitJudgement: (
      command: BeginAutonomousSourcingFitJudgementCommand,
    ) =>
      run(async () => {
        const cycleId = requireUuid(command.cycleId);
        const claimToken = requireUuid(command.claimToken);
        const batchId = requireUuid(command.batchId);
        const repairOf =
          command.repairOfAiRunId === null
            ? null
            : requireUuid(command.repairOfAiRunId);
        const rows = await execute`
          select opened.outcome, opened.batch_claim_token as "batchClaimToken",
            opened.ai_run_id as "aiRunId", opened.attempt_number as "attemptNumber",
            opened.turn, opened.prompt_version_id as "promptVersionId", opened.model,
            opened.prompt_template as "promptTemplate",
            opened.output_schema_json as "outputSchemaJson",
            opened.reasoning_effort as "reasoningEffort",
            opened.projection_version as "projectionVersion",
            opened.brief_id as "briefId", opened.brief_json as "briefJson",
            opened.persona_version_id as "personaVersionId",
            opened.persona_json as "personaJson",
            opened.learnings_version_id as "learningsVersionId",
            opened.learnings_json as "learningsJson",
            opened.examples_json as "examplesJson",
            opened.seniority_band_json as "seniorityBandJson",
            opened.result_id as "resultId",
            opened.profile_snapshot_id as "profileSnapshotId",
            opened.profile_json as "profileJson"
          from private.begin_autonomous_sourcing_fit_judgement(
            ${cycleId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
            ${batchId}::pg_catalog.uuid, ${repairOf}::pg_catalog.uuid) as opened
        `;
        return readBegin(readSingleRow(rows, beginKeys));
      }),
    closeAutonomousSourcingFitJudgeStage: (
      command: Readonly<{ cycleId: string; claimToken: string }>,
    ) =>
      run(async () => {
        const cycleId = requireUuid(command.cycleId);
        const claimToken = requireUuid(command.claimToken);
        const rows = await execute`
          select closed.outcome, closed.not_reached_count as "notReachedCount"
          from private.close_autonomous_sourcing_fit_judge_stage(
            ${cycleId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid) as closed
        `;
        return readClose(readSingleRow(rows, closeKeys));
      }),
    loadAutonomousSourcingFitJudgeExamples: (
      command: Readonly<{
        batchId: string;
        batchClaimToken: string;
        aiRunId: string;
      }>,
    ) =>
      run(async () => {
        const batchId = requireUuid(command.batchId);
        const batchClaimToken = requireUuid(command.batchClaimToken);
        const aiRunId = requireUuid(command.aiRunId);
        const rows = await execute`
          select loaded.outcome, loaded.examples_json as "examplesJson"
          from private.load_autonomous_sourcing_fit_judge_examples(
            ${batchId}::pg_catalog.uuid, ${batchClaimToken}::pg_catalog.uuid,
            ${aiRunId}::pg_catalog.uuid) as loaded
        `;
        return readExamples(readSingleRow(rows, exampleKeys));
      }),
    loadAutonomousSourcingFitJudgeStage: (
      command: Readonly<{ cycleId: string; claimToken: string }>,
    ) =>
      run(async () => {
        const cycleId = requireUuid(command.cycleId);
        const claimToken = requireUuid(command.claimToken);
        const rows = await execute`
          select loaded.outcome, loaded.planned, loaded.judged_limit as "judgedLimit",
            loaded.candidates_json as "candidatesJson", loaded.pending_json as "pendingJson"
          from private.load_autonomous_sourcing_fit_judge_stage(
            ${cycleId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid) as loaded
        `;
        return readStage(readSingleRow(rows, stageKeys));
      }),
    pinAutonomousSourcingFitJudgePrompt: (cycleId: string) =>
      run(async () => {
        const id = requireUuid(cycleId);
        const rows = await execute`
          select pinned.outcome, pinned.prompt_version_id as "promptVersionId"
          from private.pin_autonomous_sourcing_fit_judge_prompt(
            ${id}::pg_catalog.uuid) as pinned
        `;
        return readPin(readSingleRow(rows, pinKeys));
      }),
    planAutonomousSourcingFitJudgements: (
      command: Readonly<{
        cycleId: string;
        claimToken: string;
        resultIds: readonly string[];
      }>,
    ) =>
      run(async () => {
        const cycleId = requireUuid(command.cycleId);
        const claimToken = requireUuid(command.claimToken);
        if (command.resultIds.length > maximumCandidates) throw new Error();
        const resultIds = command.resultIds.map(requireUuid);
        const rows = await execute`
          select planned.outcome, planned.planned_count as "plannedCount",
            planned.waiting_count as "waitingCount"
          from private.plan_autonomous_sourcing_fit_judgements(
            ${cycleId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
            ${resultIds}::pg_catalog.uuid[]) as planned
        `;
        return readPlan(readSingleRow(rows, planKeys));
      }),
    settleAutonomousSourcingFitJudgement: (
      command: SettleAutonomousSourcingFitJudgementCommand,
    ) =>
      run(async () => {
        const operands = settleOperands(command);
        const rows = await execute`
          select settled.outcome, settled.judged_count as "judgedCount",
            settled.queued_count as "queuedCount",
            settled.hidden_count as "hiddenCount",
            settled.invalid_count as "invalidCount",
            settled.not_judged_count as "notJudgedCount",
            settled.batch_status as "batchStatus"
          from private.settle_autonomous_sourcing_fit_judgement(
            ${operands.batchId}::pg_catalog.uuid,
            ${operands.batchClaimToken}::pg_catalog.uuid,
            ${operands.aiRunId}::pg_catalog.uuid,
            ${operands.kind}::pg_catalog.text,
            ${operands.rowJson}::pg_catalog.jsonb,
            ${operands.rejectionsJson}::pg_catalog.jsonb,
            ${operands.errorCode}::pg_catalog.text,
            ${operands.inputTokenCount}::pg_catalog.int4,
            ${operands.outputTokenCount}::pg_catalog.int4,
            ${operands.costMicroUsd}::pg_catalog.int8,
            ${operands.costStatus}::pg_catalog.text) as settled
        `;
        return readSettle(readSingleRow(rows, settleKeys));
      }),
  });
}
