import type {
  AutonomousJudgeReplayBatchStatusAfterSettle,
  AutonomousJudgeReplayPendingBatch,
  AutonomousJudgeReplaySettleOutcome,
  AutonomousJudgeReplaySettleRow,
  AutonomousJudgeReplayWorkerPort,
  AutonomousJudgeReplayLearningStopReason,
  BeginAutonomousJudgeReplayBatchCommand,
  BeginAutonomousJudgeReplayBatchPortResult,
  BeginAutonomousJudgeReplayLearningPortResult,
  ClaimAutonomousJudgeReplayPortResult,
  CompleteAutonomousJudgeReplayLearningCommand,
  CompleteAutonomousJudgeReplayLearningPortResult,
  DeadLetterAutonomousJudgeReplayPortResult,
  FinalizeAutonomousJudgeReplayPortResult,
  RecordAutonomousJudgeReplayLearningAttemptCommand,
  RecordAutonomousJudgeReplayLearningAttemptPortResult,
  ReleaseAutonomousJudgeReplayPortResult,
  SettleAutonomousJudgeReplayBatchCommand,
  SettleAutonomousJudgeReplayBatchPortResult,
} from "@provena/application";
import {
  autonomousJudgeReplayRecordedStopReasons,
  autonomousLearningReplayAttemptsMaximum,
  autonomousLearningReplayStopReasons,
  autonomousSourcingReadings,
  autonomousSourcingVerdicts,
  type AutonomousJudgeReplayStopReason,
} from "@provena/domain";

import { readAutonomousSourcingLearningContext } from "./autonomous-sourcing-learning-run-repository.ts";
import {
  readJudgementBrain,
  readLearnings,
  readRows,
  readSeniorityBand,
} from "./autonomous-sourcing-judgement-repository.ts";
import {
  isRecord,
  normalizeUuidInput,
  readDate,
  readInteger,
  readMember,
  readNonEmptyString,
  readNullableMember,
  readSingleRow,
  readUuid,
  type TriageErrorFactory,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

export type AutonomousJudgeReplayQueryExecutor = TriageQueryExecutor;

/*
 * The worker doors of a judge prompt replay. Every result is read with exact keys
 * and closed vocabularies, so a database revision this adapter was not written for
 * is refused instead of half-read. Identifiers are normalized before any query, and
 * nothing here logs or echoes a row: a profile and a must-have are free text. The
 * rows sent to the settle door are checked with a strict writer of their own that
 * holds the limits the table's checks hold, and has no place for evidence or a
 * reason: a row with any other key is never sent.
 */

function fail(): never {
  throw new Error("Invalid autonomous judge replay database result.");
}

const maximumRows = 8;
/** A replay selects at most 1,000 decisions and a batch holds at most eight. */
const maximumPending = 1_000;
const maximumStableKeys = 200;
const maximumStableKeyLength = 200;
const maximumHits = 20;
const maximumCostMicroUsd = 1_000_000_000_000;
const maximumTokenCount = 2_000_000_000;
const maximumCount = 1_000;

const claimOutcomes = ["claimed", "busy", "stale", "not_found"] as const;
const claimKeys = [
  "outcome",
  "claimToken",
  "leaseExpiresAt",
  "pendingJson",
] as const;
const pendingKeys = ["batchId", "batchIndex", "attemptCount"] as const;
const beginKeys = [
  "outcome",
  "batchClaimToken",
  "aiRunId",
  "attemptNumber",
  "promptVersionId",
  "model",
  "promptTemplate",
  "outputSchemaJson",
  "reasoningEffort",
  "projectionVersion",
  "roleBrainJson",
  "learningsVersionId",
  "learningsJson",
  "examplesJson",
  "rowsJson",
  "seniorityBand",
] as const;
const beginRefusals = [
  "invalid_request",
  "stale",
  "not_found",
  "already_settled",
  "busy",
  "prompt_unavailable",
  "cost_cap_reached",
  "learning_not_ready",
] as const satisfies readonly Exclude<
  BeginAutonomousJudgeReplayBatchPortResult["outcome"],
  "admitted"
>[];
const reasoningEfforts = ["minimal", "low", "medium", "high"] as const;
const settleKeys = [
  "outcome",
  "judgedCount",
  "invalidCount",
  "notReachedCount",
  "batchStatus",
] as const;
const settleOutcomes = [
  "settled",
  "replayed",
  "stale",
  "invalid_request",
  "not_found",
] as const satisfies readonly SettleAutonomousJudgeReplayBatchPortResult["outcome"][];
const batchStatuses = [
  "pending",
  "persisted",
] as const satisfies readonly AutonomousJudgeReplayBatchStatusAfterSettle[];
const attemptOutcomes = [
  "answered",
  "provider_failed",
  "judge_unavailable",
] as const satisfies readonly AutonomousJudgeReplaySettleOutcome[];
const doorFailureCodes = [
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
const invalidReasons = [
  "output_invalid",
  "missing_from_answer",
  "must_have_coverage",
  "unknown_anti_pattern",
  "protected_attribute",
] as const;
const releaseOutcomes = [
  "released",
  "stale",
  "invalid_state",
] as const satisfies readonly ReleaseAutonomousJudgeReplayPortResult["outcome"][];
const finalizeKeys = [
  "outcome",
  "judgedCount",
  "invalidCount",
  "skippedCount",
  "notReachedCount",
] as const;
const finalizeOutcomes = [
  "finalized",
  "replayed",
  "stale",
  "not_found",
  "invalid_request",
] as const satisfies readonly FinalizeAutonomousJudgeReplayPortResult["outcome"][];
const beginLearningKeys = [
  "outcome",
  "stopReason",
  "aiRunId",
  "attemptNumber",
  "promptVersionId",
  "model",
  "promptTemplate",
  "outputSchemaJson",
  "reasoningEffort",
  "contextJson",
] as const;
const beginLearningOutcomes = [
  "admitted",
  "not_applicable",
  "already_completed",
  "stopped",
  "stale",
  "not_found",
  "invalid_request",
] as const satisfies readonly BeginAutonomousJudgeReplayLearningPortResult["outcome"][];
/** A learning step stops for one of its own six reasons or for the cap it shares with the judge stage. */
const learningStopReasons = [
  ...autonomousLearningReplayStopReasons,
  "cost_cap_reached",
] as const satisfies readonly AutonomousJudgeReplayLearningStopReason[];
const recordLearningKeys = ["outcome", "stopReason"] as const;
const recordLearningOutcomes = [
  "retry",
  "stopped",
  "replayed",
  "not_found",
  "invalid_request",
] as const satisfies readonly RecordAutonomousJudgeReplayLearningAttemptPortResult["outcome"][];
const completeLearningKeys = [
  "outcome",
  "humanLinesKept",
  "agentLinesWritten",
  "examplesWritten",
] as const;
const completeLearningOutcomes = [
  "completed",
  "completion_refused",
  "replayed",
  "stale",
  "not_found",
  "invalid_request",
] as const satisfies readonly CompleteAutonomousJudgeReplayLearningPortResult["outcome"][];
const learningProviderFailureCodes = [
  "provider_rate_limited",
  "provider_refused",
  "provider_timeout",
  "provider_unavailable",
  "provider_unknown_failure",
  "provider_incomplete",
] as const;
const learningAgentUnavailableCodes = [
  "configuration_unavailable",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_permission_denied",
] as const;
const learningRecordedOutcomes = [
  "output_invalid",
  "provider_failed",
  "agent_unavailable",
] as const satisfies readonly RecordAutonomousJudgeReplayLearningAttemptCommand["outcome"][];
const learningCountKeys = [
  "droppedDismissed",
  "droppedDuplicate",
  "droppedMixedOutcome",
  "droppedOverLimit",
  "droppedPersonalData",
  "droppedProtected",
  "droppedUncited",
  "examplesFilled",
  "humanLinesScreenedOut",
] as const;
const maximumAnswerLines = 50;
const maximumLineCitations = 20;
const maximumExamples = 50;
const deadLetterKeys = ["outcome", "retryAt"] as const;
const deadLetterOutcomes = [
  "dead_lettered",
  "busy",
  "replayed",
  "not_found",
] as const satisfies readonly DeadLetterAutonomousJudgeReplayPortResult["outcome"][];

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------

function readExactRow(
  row: Readonly<Record<string, unknown>>,
  keys: readonly string[],
): Readonly<Record<string, unknown>> {
  if (
    Object.keys(row).length !== keys.length ||
    keys.some((key) => !Object.hasOwn(row, key))
  ) {
    fail();
  }
  return row;
}

function readPending(value: unknown): AutonomousJudgeReplayPendingBatch {
  if (!isRecord(value)) fail();
  const record = readExactRow(value, pendingKeys);
  return Object.freeze({
    attemptCount: readInteger(record.attemptCount, 0, 1),
    batchId: readUuid(record.batchId),
    batchIndex: readInteger(record.batchIndex, 0, maximumPending),
  });
}

function readClaim(
  row: Readonly<Record<string, unknown>>,
): ClaimAutonomousJudgeReplayPortResult {
  const outcome = readMember(row.outcome, claimOutcomes);
  if (outcome === "claimed") {
    if (
      !Array.isArray(row.pendingJson) ||
      row.pendingJson.length > maximumPending
    ) {
      fail();
    }
    const pending = (row.pendingJson as readonly unknown[]).map(readPending);
    if (
      new Set(pending.map((entry) => entry.batchId)).size !== pending.length ||
      new Set(pending.map((entry) => entry.batchIndex)).size !== pending.length
    ) {
      fail();
    }
    return Object.freeze({
      claimToken: readUuid(row.claimToken),
      leaseExpiresAt: readDate(row.leaseExpiresAt).toISOString(),
      outcome,
      pending: Object.freeze(pending),
    });
  }
  if (row.claimToken !== null || row.pendingJson !== null) fail();
  if (outcome === "busy") {
    return Object.freeze({
      outcome,
      retryAt: readDate(row.leaseExpiresAt).toISOString(),
    });
  }
  if (row.leaseExpiresAt !== null) fail();
  return Object.freeze({ outcome });
}

function readBegin(
  row: Readonly<Record<string, unknown>>,
): BeginAutonomousJudgeReplayBatchPortResult {
  if (row.outcome !== "admitted") {
    const outcome = readMember(row.outcome, beginRefusals);
    for (const key of beginKeys) {
      if (key !== "outcome" && row[key] !== null) fail();
    }
    return Object.freeze({ outcome });
  }
  const schema = row.outputSchemaJson;
  if (!isRecord(schema)) fail();
  return Object.freeze({
    aiRunId: readUuid(row.aiRunId),
    attemptNumber: readInteger(row.attemptNumber, 1, 2),
    batchClaimToken: readUuid(row.batchClaimToken),
    jsonSchema: schema,
    model: readNonEmptyString(row.model),
    outcome: "admitted" as const,
    projectionVersion: readInteger(row.projectionVersion, 1, 32_767),
    promptTemplate: readNonEmptyString(row.promptTemplate),
    promptVersionId: readUuid(row.promptVersionId),
    reasoningEffort: readNullableMember(row.reasoningEffort, reasoningEfforts),
    roleBrain: readJudgementBrain(row.roleBrainJson),
    rows: readRows(row.rowsJson),
    seniorityBand: readSeniorityBand(row.seniorityBand),
    ...readLearnings(row),
  });
}

function readSettle(
  row: Readonly<Record<string, unknown>>,
): SettleAutonomousJudgeReplayBatchPortResult {
  const outcome = readMember(row.outcome, settleOutcomes);
  if (outcome === "settled" || outcome === "replayed") {
    return Object.freeze({
      batchStatus: readMember(row.batchStatus, batchStatuses),
      invalidCount: readInteger(row.invalidCount, 0, maximumRows),
      judgedCount: readInteger(row.judgedCount, 0, maximumRows),
      notReachedCount: readInteger(row.notReachedCount, 0, maximumRows),
      outcome,
    });
  }
  for (const key of settleKeys) {
    if (key !== "outcome" && row[key] !== null) fail();
  }
  return Object.freeze({ outcome });
}

function readBeginLearning(
  row: Readonly<Record<string, unknown>>,
): BeginAutonomousJudgeReplayLearningPortResult {
  const outcome = readMember(row.outcome, beginLearningOutcomes);
  if (outcome === "admitted") {
    const schema = row.outputSchemaJson;
    if (!isRecord(schema) || row.stopReason !== null) fail();
    return Object.freeze({
      aiRunId: readUuid(row.aiRunId),
      attemptNumber: readInteger(
        row.attemptNumber,
        1,
        autonomousLearningReplayAttemptsMaximum,
      ),
      context: readAutonomousSourcingLearningContext(row.contextJson),
      outcome,
      prompt: Object.freeze({
        jsonSchema: schema,
        model: readNonEmptyString(row.model),
        promptTemplate: readNonEmptyString(row.promptTemplate),
        reasoningEffort: readNullableMember(
          row.reasoningEffort,
          reasoningEfforts,
        ),
      }),
      promptVersionId: readUuid(row.promptVersionId),
    });
  }
  for (const key of beginLearningKeys) {
    if (key !== "outcome" && key !== "stopReason" && row[key] !== null) fail();
  }
  if (outcome === "stopped") {
    return Object.freeze({
      outcome,
      stopReason: readMember(row.stopReason, learningStopReasons),
    });
  }
  if (row.stopReason !== null) fail();
  return Object.freeze({ outcome });
}

function readRecordLearning(
  row: Readonly<Record<string, unknown>>,
): RecordAutonomousJudgeReplayLearningAttemptPortResult {
  const outcome = readMember(row.outcome, recordLearningOutcomes);
  if (outcome === "stopped") {
    return Object.freeze({
      outcome,
      stopReason: readMember(row.stopReason, learningStopReasons),
    });
  }
  if (row.stopReason !== null) fail();
  return Object.freeze({ outcome });
}

function readCompleteLearning(
  row: Readonly<Record<string, unknown>>,
): CompleteAutonomousJudgeReplayLearningPortResult {
  const outcome = readMember(row.outcome, completeLearningOutcomes);
  if (outcome === "completed") {
    return Object.freeze({
      agentLinesWritten: readInteger(row.agentLinesWritten, 0, 50),
      examplesWritten: readInteger(row.examplesWritten, 0, 50),
      humanLinesKept: readInteger(row.humanLinesKept, 0, 50),
      outcome,
    });
  }
  for (const key of completeLearningKeys) {
    if (key !== "outcome" && row[key] !== null) fail();
  }
  return Object.freeze({ outcome });
}

function readFinalize(
  row: Readonly<Record<string, unknown>>,
): FinalizeAutonomousJudgeReplayPortResult {
  const outcome = readMember(row.outcome, finalizeOutcomes);
  if (outcome === "finalized" || outcome === "replayed") {
    return Object.freeze({
      invalidCount: readInteger(row.invalidCount, 0, maximumCount),
      judgedCount: readInteger(row.judgedCount, 0, maximumCount),
      notReachedCount: readInteger(row.notReachedCount, 0, maximumCount),
      outcome,
      skippedCount: readInteger(row.skippedCount, 0, maximumCount),
    });
  }
  for (const key of finalizeKeys) {
    if (key !== "outcome" && row[key] !== null) fail();
  }
  return Object.freeze({ outcome });
}

function readDeadLetter(
  row: Readonly<Record<string, unknown>>,
): DeadLetterAutonomousJudgeReplayPortResult {
  const outcome = readMember(row.outcome, deadLetterOutcomes);
  if (outcome === "busy") {
    return Object.freeze({
      outcome,
      retryAt: readDate(row.retryAt).toISOString(),
    });
  }
  if (row.retryAt !== null) fail();
  return Object.freeze({ outcome });
}

// ---------------------------------------------------------------------------
// Operands, checked before anything is sent
// ---------------------------------------------------------------------------

function requireUuid(value: string): string {
  const normalized = normalizeUuidInput(value);
  if (normalized === null) throw new Error();
  return normalized;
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

function requireCount(value: number, maximum: number): number {
  if (!Number.isSafeInteger(value) || value < 0 || value > maximum) {
    throw new Error();
  }
  return value;
}

/** The length of a stored key in code points, which is what the table counts. */
function requireKey(value: unknown): string {
  if (
    typeof value !== "string" ||
    Array.from(value).length < 1 ||
    Array.from(value).length > maximumStableKeyLength
  ) {
    throw new Error();
  }
  return value;
}

const verdictRank = { maybe: 1, no: 0, strong: 2 } as const;

/** One row for the settle door, with the verdict rules checked once more. */
function requireRow(row: AutonomousJudgeReplaySettleRow) {
  const record: Record<string, unknown> = { ...row };
  const resultId = requireUuid(row.resultId);
  if (row.status === "invalid") {
    if (Object.keys(record).sort().join() !== "invalidReason,resultId,status") {
      throw new Error();
    }
    return {
      antiPatternKeys: null,
      invalidReason: requireMember(row.invalidReason, invalidReasons),
      modelVerdict: null,
      readings: null,
      resultId,
      status: "invalid" as const,
      verdict: null,
    };
  }
  if (row.status !== "judged") throw new Error();
  if (
    Object.keys(record).sort().join() !==
    "antiPatternKeys,modelVerdict,readings,resultId,status,verdict"
  ) {
    throw new Error();
  }
  const modelVerdict = requireMember(
    row.modelVerdict,
    autonomousSourcingVerdicts,
  );
  const verdict = requireMember(row.verdict, autonomousSourcingVerdicts);
  if (
    !Array.isArray(row.readings) ||
    !Array.isArray(row.antiPatternKeys) ||
    row.readings.length > maximumStableKeys ||
    row.antiPatternKeys.length > maximumHits
  ) {
    throw new Error();
  }
  const readings = row.readings.map((reading) => {
    const entry: Record<string, unknown> = { ...reading };
    if (Object.keys(entry).sort().join() !== "reading,stableKey") {
      throw new Error();
    }
    return Object.freeze({
      reading: requireMember(reading.reading, autonomousSourcingReadings),
      stableKey: requireKey(reading.stableKey),
    });
  });
  const hits = row.antiPatternKeys.map(requireKey);
  if (
    new Set(readings.map((reading) => reading.stableKey)).size !==
      readings.length ||
    new Set(hits).size !== hits.length
  ) {
    throw new Error();
  }
  if (verdictRank[verdict] > verdictRank[modelVerdict]) throw new Error();
  if (
    (readings.some((reading) => reading.reading === "not_met") ||
      hits.length > 0) &&
    verdict !== "no"
  ) {
    throw new Error();
  }
  if (
    verdict === "strong" &&
    (readings.length === 0 ||
      readings.some((reading) => reading.reading !== "met"))
  ) {
    throw new Error();
  }
  return {
    antiPatternKeys: hits,
    invalidReason: null,
    modelVerdict,
    readings,
    resultId,
    status: "judged" as const,
    verdict,
  };
}

/** The operands of one settlement, checked before anything is sent. */
function settleOperands(command: SettleAutonomousJudgeReplayBatchCommand) {
  const outcome = requireMember(command.outcome, attemptOutcomes);
  // Rows go with an answer and a provider code with a failure, so the door
  // never has to guess which one a caller meant.
  if ((command.rows !== null) !== (outcome === "answered")) throw new Error();
  const errorCode =
    command.errorCode === null
      ? null
      : requireMember(
          command.errorCode,
          outcome === "judge_unavailable" ? unavailableCodes : doorFailureCodes,
        );
  if ((errorCode !== null) !== (outcome !== "answered")) throw new Error();
  const rows = command.rows === null ? null : command.rows.map(requireRow);
  if (rows !== null) {
    if (rows.length > maximumRows) throw new Error();
    if (new Set(rows.map((row) => row.resultId)).size !== rows.length) {
      throw new Error();
    }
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
    outcome,
    outputTokenCount: requireCount(command.outputTokenCount, maximumTokenCount),
    rowsJson: rows === null ? null : JSON.stringify(rows),
  };
}

/** The operands of one learning record, checked before anything is sent. */
function recordLearningOperands(
  command: RecordAutonomousJudgeReplayLearningAttemptCommand,
) {
  const outcome = requireMember(command.outcome, learningRecordedOutcomes);
  // A code goes with a provider failure or an agent that is not available, and an agent that is not
  // available gives one of four, so the door never has to guess which one a caller meant.
  const errorCode =
    command.errorCode === null
      ? null
      : requireMember(
          command.errorCode,
          outcome === "agent_unavailable"
            ? learningAgentUnavailableCodes
            : learningProviderFailureCodes,
        );
  if ((errorCode !== null) !== (outcome !== "output_invalid")) {
    throw new Error();
  }
  const cost = command.cost;
  return {
    aiRunId: requireUuid(command.aiRunId),
    costMicroUsd:
      cost.status === "calculated"
        ? requireCount(cost.costMicroUsd, maximumCostMicroUsd)
        : null,
    costStatus: requireMember(cost.status, [
      "calculated",
      "unpriced",
      "unknown",
    ] as const),
    errorCode,
    inputTokenCount: requireCount(command.inputTokenCount, maximumTokenCount),
    outcome,
    outputTokenCount: requireCount(command.outputTokenCount, maximumTokenCount),
    replayId: requireUuid(command.replayId),
  };
}

/**
 * The operands of one learning completion, checked before anything is sent. The answer is lines of
 * exactly {basedOnLine, decisions, text} and examples as numbers, and the counts are exactly the nine the
 * door holds, each a whole number.
 */
function completeLearningOperands(
  command: CompleteAutonomousJudgeReplayLearningCommand,
) {
  if (
    command.answer.lines.length > maximumAnswerLines ||
    command.answer.examples.length > maximumExamples
  ) {
    throw new Error();
  }
  const number = (value: number) => {
    if (!Number.isSafeInteger(value) || value < 1 || value > 999) {
      throw new Error();
    }
    return value;
  };
  const answer = {
    examples: command.answer.examples.map(number),
    lines: command.answer.lines.map((line) => {
      if (
        line.decisions.length > maximumLineCitations ||
        typeof line.text !== "string"
      ) {
        throw new Error();
      }
      return {
        basedOnLine:
          line.basedOnLine === null ? null : requireCount(line.basedOnLine, 99),
        decisions: line.decisions.map(number),
        text: line.text,
      };
    }),
  };
  const counts = Object.fromEntries(
    learningCountKeys.map((key) => [
      key,
      requireCount(command.counts[key], 100_000),
    ]),
  );
  const cost = command.cost;
  return {
    aiRunId: requireUuid(command.aiRunId),
    answerJson: JSON.stringify(answer),
    claimToken: requireUuid(command.claimToken),
    costMicroUsd:
      cost.status === "calculated"
        ? requireCount(cost.costMicroUsd, maximumCostMicroUsd)
        : null,
    costStatus: requireMember(cost.status, [
      "calculated",
      "unpriced",
      "unknown",
    ] as const),
    countsJson: JSON.stringify(counts),
    inputTokenCount: requireCount(command.inputTokenCount, maximumTokenCount),
    outputTokenCount: requireCount(command.outputTokenCount, maximumTokenCount),
    replayId: requireUuid(command.replayId),
  };
}

function requireStopReason(
  value: AutonomousJudgeReplayStopReason | null,
): AutonomousJudgeReplayStopReason | null {
  return value === null
    ? null
    : requireMember(value, autonomousJudgeReplayRecordedStopReasons);
}

/** The worker doors of a judge replay: the claim, the paid attempt and its cost, and the ends. */
export function createAutonomousJudgeReplayWorkerRepository(
  execute: AutonomousJudgeReplayQueryExecutor,
  createError: TriageErrorFactory,
): AutonomousJudgeReplayWorkerPort {
  const run = async <T>(operation: () => Promise<T>): Promise<T> => {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  };

  return Object.freeze({
    beginAutonomousJudgeReplayBatch: (
      command: BeginAutonomousJudgeReplayBatchCommand,
    ) =>
      run(async () => {
        const replayId = requireUuid(command.replayId);
        const claimToken = requireUuid(command.claimToken);
        const batchId = requireUuid(command.batchId);
        const rows = await execute`
          select opened.outcome, opened.batch_claim_token as "batchClaimToken",
            opened.ai_run_id as "aiRunId", opened.attempt_number as "attemptNumber",
            opened.prompt_version_id as "promptVersionId", opened.model,
            opened.prompt_template as "promptTemplate",
            opened.output_schema_json as "outputSchemaJson",
            opened.reasoning_effort as "reasoningEffort",
            opened.projection_version as "projectionVersion",
            opened.role_brain_json as "roleBrainJson",
            opened.learnings_version_id as "learningsVersionId",
            opened.learnings_json as "learningsJson",
            opened.examples_json as "examplesJson",
            opened.rows_json as "rowsJson",
            opened.seniority_band_json as "seniorityBand"
          from private.begin_autonomous_sourcing_judge_replay_batch_v2(
            ${replayId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
            ${batchId}::pg_catalog.uuid) as opened
        `;
        return readBegin(readSingleRow(rows, beginKeys));
      }),
    beginAutonomousJudgeReplayLearning: (
      command: Parameters<
        AutonomousJudgeReplayWorkerPort["beginAutonomousJudgeReplayLearning"]
      >[0],
    ) =>
      run(async () => {
        const replayId = requireUuid(command.replayId);
        const claimToken = requireUuid(command.claimToken);
        const rows = await execute`
          select opened.outcome, opened.stop_reason as "stopReason",
            opened.ai_run_id as "aiRunId", opened.attempt_number as "attemptNumber",
            opened.prompt_version_id as "promptVersionId", opened.model,
            opened.prompt_template as "promptTemplate",
            opened.output_schema_json as "outputSchemaJson",
            opened.reasoning_effort as "reasoningEffort",
            opened.context_json as "contextJson"
          from private.begin_autonomous_sourcing_judge_replay_learning(
            ${replayId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid) as opened
        `;
        return readBeginLearning(readSingleRow(rows, beginLearningKeys));
      }),
    claimAutonomousJudgeReplay: (replayId: string) =>
      run(async () => {
        const id = requireUuid(replayId);
        const rows = await execute`
          select claimed.outcome, claimed.claim_token as "claimToken",
            claimed.lease_expires_at as "leaseExpiresAt",
            claimed.pending_json as "pendingJson"
          from private.claim_autonomous_sourcing_judge_replay(
            ${id}::pg_catalog.uuid) as claimed
        `;
        return readClaim(readSingleRow(rows, claimKeys));
      }),
    completeAutonomousJudgeReplayLearning: (
      command: CompleteAutonomousJudgeReplayLearningCommand,
    ) =>
      run(async () => {
        const operands = completeLearningOperands(command);
        const rows = await execute`
          select completed.outcome, completed.human_lines_kept as "humanLinesKept",
            completed.agent_lines_written as "agentLinesWritten",
            completed.examples_written as "examplesWritten"
          from private.complete_autonomous_sourcing_judge_replay_learning(
            ${operands.replayId}::pg_catalog.uuid,
            ${operands.claimToken}::pg_catalog.uuid,
            ${operands.aiRunId}::pg_catalog.uuid,
            ${operands.answerJson}::pg_catalog.jsonb,
            ${operands.countsJson}::pg_catalog.jsonb,
            ${operands.inputTokenCount}::pg_catalog.int4,
            ${operands.outputTokenCount}::pg_catalog.int4,
            ${operands.costMicroUsd}::pg_catalog.int8,
            ${operands.costStatus}::pg_catalog.text) as completed
        `;
        return readCompleteLearning(readSingleRow(rows, completeLearningKeys));
      }),
    deadLetterAutonomousJudgeReplay: (replayId: string) =>
      run(async () => {
        const id = requireUuid(replayId);
        const rows = await execute`
          select ended.outcome, ended.retry_at as "retryAt"
          from private.dead_letter_autonomous_sourcing_judge_replay(
            ${id}::pg_catalog.uuid) as ended
        `;
        return readDeadLetter(readSingleRow(rows, deadLetterKeys));
      }),
    finalizeAutonomousJudgeReplay: (
      command: Parameters<
        AutonomousJudgeReplayWorkerPort["finalizeAutonomousJudgeReplay"]
      >[0],
    ) =>
      run(async () => {
        const replayId = requireUuid(command.replayId);
        const claimToken = requireUuid(command.claimToken);
        const stopReason = requireStopReason(command.stopReason);
        const rows = await execute`
          select ended.outcome, ended.judged_count as "judgedCount",
            ended.invalid_count as "invalidCount",
            ended.skipped_count as "skippedCount",
            ended.not_reached_count as "notReachedCount"
          from private.finalize_autonomous_sourcing_judge_replay(
            ${replayId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
            ${stopReason}::pg_catalog.text) as ended
        `;
        return readFinalize(readSingleRow(rows, finalizeKeys));
      }),
    recordAutonomousJudgeReplayLearningAttempt: (
      command: RecordAutonomousJudgeReplayLearningAttemptCommand,
    ) =>
      run(async () => {
        const operands = recordLearningOperands(command);
        const rows = await execute`
          select recorded.outcome, recorded.stop_reason as "stopReason"
          from private.record_autonomous_sourcing_judge_replay_learning_attempt(
            ${operands.replayId}::pg_catalog.uuid,
            ${operands.aiRunId}::pg_catalog.uuid,
            ${operands.outcome}::pg_catalog.text,
            ${operands.errorCode}::pg_catalog.text,
            ${operands.inputTokenCount}::pg_catalog.int4,
            ${operands.outputTokenCount}::pg_catalog.int4,
            ${operands.costMicroUsd}::pg_catalog.int8,
            ${operands.costStatus}::pg_catalog.text) as recorded
        `;
        return readRecordLearning(readSingleRow(rows, recordLearningKeys));
      }),
    releaseAutonomousJudgeReplay: (
      command: Parameters<
        AutonomousJudgeReplayWorkerPort["releaseAutonomousJudgeReplay"]
      >[0],
    ) =>
      run(async () => {
        const replayId = requireUuid(command.replayId);
        const claimToken = requireUuid(command.claimToken);
        const rows = await execute`
          select released.outcome
          from private.release_autonomous_sourcing_judge_replay(
            ${replayId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid) as released
        `;
        return Object.freeze({
          outcome: readMember(
            readSingleRow(rows, ["outcome"]).outcome,
            releaseOutcomes,
          ),
        });
      }),
    settleAutonomousJudgeReplayBatch: (
      command: SettleAutonomousJudgeReplayBatchCommand,
    ) =>
      run(async () => {
        const operands = settleOperands(command);
        const rows = await execute`
          select settled.outcome, settled.judged_count as "judgedCount",
            settled.invalid_count as "invalidCount",
            settled.not_reached_count as "notReachedCount",
            settled.batch_status as "batchStatus"
          from private.settle_autonomous_sourcing_judge_replay_batch(
            ${operands.batchId}::pg_catalog.uuid,
            ${operands.batchClaimToken}::pg_catalog.uuid,
            ${operands.aiRunId}::pg_catalog.uuid,
            ${operands.outcome}::pg_catalog.text,
            ${operands.rowsJson}::pg_catalog.jsonb,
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
