import type {
  AutonomousSourcingJudgeExample,
  AutonomousSourcingJudgementBatchStatus,
  AutonomousSourcingJudgementBrain,
  AutonomousSourcingJudgementRow,
  AutonomousSourcingJudgementSettleOutcome,
  AutonomousSourcingJudgementSettleRow,
  AutonomousSourcingJudgementWorkerPort,
  AutonomousSourcingPendingJudgementBatch,
  BeginAutonomousSourcingJudgementBatchCommand,
  BeginAutonomousSourcingJudgementBatchPortResult,
  ClaimAutonomousSourcingJudgementStagePortResult,
  PinAutonomousSourcingJudgementPromptPortResult,
  SettleAutonomousSourcingJudgementBatchCommand,
  SettleAutonomousSourcingJudgementBatchPortResult,
} from "@provena/application";
import {
  autonomousSourcingLearningExamplesCeiling,
  autonomousSourcingLearningExampleKinds,
  autonomousSourcingLearningLineMaxLength,
  autonomousSourcingLearningLinesCeiling,
  autonomousSourcingReadings,
  autonomousSourcingReviewDecisions,
  autonomousSourcingReviewReasonCodes,
  autonomousSourcingSeniorityFits,
  autonomousSourcingVerdicts,
  isValidRoleBrainSeniorityBand,
  roleBrainSeniorityLevels,
  type AutonomousSourcingReading,
  type AutonomousSourcingStoredAntiPatternHit,
  type AutonomousSourcingStoredReading,
  type RoleBrainSeniorityBand,
} from "@provena/domain";

import {
  isRecord,
  normalizeUuidInput,
  readDate,
  readInteger,
  readMember,
  readNonEmptyString,
  readNullableMember,
  readRecord,
  readSingleRow,
  readUuid,
  type TriageErrorFactory,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

export type AutonomousSourcingJudgementQueryExecutor = TriageQueryExecutor;

/*
 * Every result is read with exact keys and closed vocabularies, so a database
 * revision this adapter was not written for is refused instead of half-read.
 * Identifiers are normalized before any query, and nothing here logs or echoes a
 * row: a profile, a must-have and a reason are free text. This package does not
 * import `@provena/contracts` (the dependency-cruiser package boundary), so the
 * readings and rows sent to the settle door are checked with strict readers of
 * their own, which hold the same limits the table checks do.
 */

function fail(): never {
  throw new Error("Invalid autonomous sourcing judgement database result.");
}

/** A batch holds at most this many profiles. */
const maximumRows = 8;
/** A cycle plans at most the policy's companies times profiles; far fewer batches. */
const maximumPending = 2_000;
const maximumItemsPerSection = 20;
const maximumItemTextLength = 1_000;
const maximumStableKeys = 200;
const maximumStableKeyLength = 200;
const maximumEvidenceLength = 300;
const maximumReasonLength = 300;
const maximumCostMicroUsd = 1_000_000_000_000;
const maximumTokenCount = 2_000_000_000;

const pinOutcomes = [
  "pinned",
  "replayed",
  "unavailable",
  "stale",
  "not_found",
] as const;
const pinKeys = ["outcome", "promptVersionId"] as const;
const stageOutcomes = [
  "claimed",
  "busy",
  "stale",
  "not_found",
  "prompt_unavailable",
] as const;
const stageKeys = [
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
  "rowsJson",
  "learningsVersionId",
  "learningsJson",
  "examplesJson",
  "seniorityBand",
] as const;
const exampleKeys = ["kind", "outcome", "judgeVerdict", "quickPicks"] as const;
const beginRefusals = [
  "invalid_request",
  "stale",
  "not_found",
  "already_settled",
  "busy",
  "role_inactive",
  "prompt_unavailable",
  "cycle_cap_reached",
  "monthly_cap_reached",
] as const satisfies readonly Exclude<
  BeginAutonomousSourcingJudgementBatchPortResult["outcome"],
  "admitted"
>[];
const brainKeys = [
  "mustHaves",
  "antiPatterns",
  "niceToHaves",
  "targetBackgrounds",
  "seniority",
  "locationRule",
  "mustHaveKeys",
] as const;
const rowKeys = ["resultId", "profileSnapshotId", "profileJson"] as const;
const settleKeys = [
  "outcome",
  "judgedCount",
  "queuedCount",
  "hiddenCount",
  "invalidCount",
  "notJudgedCount",
  "batchStatus",
] as const;
const settleOutcomes = [
  "settled",
  "replayed",
  "stale",
  "invalid_request",
  "not_found",
] as const satisfies readonly SettleAutonomousSourcingJudgementBatchPortResult["outcome"][];
const batchStatuses = [
  "queued",
  "claimed",
  "persisted",
  "failed",
] as const satisfies readonly AutonomousSourcingJudgementBatchStatus[];
const reasoningEfforts = ["minimal", "low", "medium", "high"] as const;
const attemptOutcomes = [
  "answered",
  "provider_failed",
  "judge_unavailable",
] as const satisfies readonly AutonomousSourcingJudgementSettleOutcome[];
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

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------

function readItemText(value: unknown): string {
  const text = readNonEmptyString(value);
  if (text.length > maximumItemTextLength) fail();
  return text;
}

function readStableKey(value: unknown): string {
  const key = readNonEmptyString(value);
  if (key.length > maximumStableKeyLength) fail();
  return key;
}

function readItems<T>(
  value: unknown,
  keys: readonly string[],
  read: (record: Readonly<Record<string, unknown>>) => T,
): readonly T[] {
  if (!Array.isArray(value) || value.length > maximumItemsPerSection) fail();
  return Object.freeze(value.map((entry) => read(readRecord(entry, keys))));
}

export function readJudgementBrain(
  value: unknown,
): AutonomousSourcingJudgementBrain {
  const record = readRecord(value, brainKeys);
  const keyed = (list: unknown) =>
    readItems(list, ["stableKey", "text"], (item) =>
      Object.freeze({
        stableKey: readStableKey(item.stableKey),
        text: readItemText(item.text),
      }),
    );
  const plain = (list: unknown) =>
    readItems(list, ["text"], (item) =>
      Object.freeze({ text: readItemText(item.text) }),
    );
  if (
    !Array.isArray(record.mustHaveKeys) ||
    record.mustHaveKeys.length > maximumStableKeys
  ) {
    fail();
  }
  const mustHaveKeys = record.mustHaveKeys.map(readStableKey);
  if (new Set(mustHaveKeys).size !== mustHaveKeys.length) fail();
  const mustHaves = keyed(record.mustHaves);
  // A must-have that is sent is one of the version's must-haves.
  if (mustHaves.some((item) => !mustHaveKeys.includes(item.stableKey))) fail();
  return Object.freeze({
    antiPatterns: keyed(record.antiPatterns),
    locationRule: plain(record.locationRule),
    mustHaveKeys: Object.freeze(mustHaveKeys),
    mustHaves,
    niceToHaves: plain(record.niceToHaves),
    seniority: plain(record.seniority),
    targetBackgrounds: plain(record.targetBackgrounds),
  });
}

export function readRows(
  value: unknown,
): readonly AutonomousSourcingJudgementRow[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > maximumRows) {
    fail();
  }
  const rows = value.map((entry) => {
    const record = readRecord(entry, rowKeys);
    if (!isRecord(record.profileJson)) fail();
    return Object.freeze({
      profileJson: record.profileJson,
      profileSnapshotId: readUuid(record.profileSnapshotId),
      resultId: readUuid(record.resultId),
    });
  });
  if (new Set(rows.map((entry) => entry.resultId)).size !== rows.length) fail();
  return Object.freeze(rows);
}

function readPin(
  row: Readonly<Record<string, unknown>>,
): PinAutonomousSourcingJudgementPromptPortResult {
  const outcome = readMember(row.outcome, pinOutcomes);
  if (outcome === "pinned" || outcome === "replayed") {
    return Object.freeze({
      outcome,
      promptVersionId: readUuid(row.promptVersionId),
    });
  }
  if (row.promptVersionId !== null) fail();
  return Object.freeze({ outcome });
}

function readPending(value: unknown): AutonomousSourcingPendingJudgementBatch {
  const record = readRecord(value, pendingKeys);
  return Object.freeze({
    attemptCount: readInteger(record.attemptCount, 0, 1),
    batchId: readUuid(record.batchId),
    batchIndex: readInteger(record.batchIndex, 0, maximumPending),
  });
}

function readStage(
  row: Readonly<Record<string, unknown>>,
): ClaimAutonomousSourcingJudgementStagePortResult {
  const outcome = readMember(row.outcome, stageOutcomes);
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
): BeginAutonomousSourcingJudgementBatchPortResult {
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

/**
 * Null for a Role Brain version with no band, and otherwise a band the domain's exact validator
 * accepts: all four fields, nothing else, levels on the ladder and years from 0 to 50 in order.
 */
export function readSeniorityBand(
  value: unknown,
): RoleBrainSeniorityBand | null {
  if (value === null) return null;
  if (!isValidRoleBrainSeniorityBand(value)) fail();
  return Object.freeze({
    levelMax: value.levelMax,
    levelMin: value.levelMin,
    yearsMax: value.yearsMax,
    yearsMin: value.yearsMin,
  });
}

/**
 * What the judge reads of the version the cycle pinned: its lines in order and
 * its examples. Exact keys and closed sets, so a payload this adapter was not
 * written for throws, which fails the attempt closed, and never reaches the
 * judge. An example has no note and no profile to read.
 */
export function readLearnings(
  row: Readonly<Record<string, unknown>>,
): Pick<
  Extract<
    BeginAutonomousSourcingJudgementBatchPortResult,
    { outcome: "admitted" }
  >,
  "examples" | "learnings" | "learningsVersionId"
> {
  const lines = row.learningsJson;
  const examples = row.examplesJson;
  if (
    !Array.isArray(lines) ||
    lines.length > autonomousSourcingLearningLinesCeiling ||
    !Array.isArray(examples) ||
    examples.length > autonomousSourcingLearningExamplesCeiling
  ) {
    fail();
  }
  const learningsVersionId =
    row.learningsVersionId === null ? null : readUuid(row.learningsVersionId);
  if (
    learningsVersionId === null &&
    (lines.length > 0 || examples.length > 0)
  ) {
    fail();
  }
  return {
    examples: Object.freeze(
      examples.map((entry: unknown): AutonomousSourcingJudgeExample => {
        const record = readRecord(entry, exampleKeys);
        const picks = record.quickPicks;
        if (
          !Array.isArray(picks) ||
          picks.length > autonomousSourcingReviewReasonCodes.length
        ) {
          fail();
        }
        return Object.freeze({
          judgeVerdict: readNullableMember(
            record.judgeVerdict,
            autonomousSourcingVerdicts,
          ),
          kind: readMember(record.kind, autonomousSourcingLearningExampleKinds),
          outcome: readMember(
            record.outcome,
            autonomousSourcingReviewDecisions,
          ),
          quickPicks: Object.freeze(
            picks.map((pick: unknown) =>
              readMember(pick, autonomousSourcingReviewReasonCodes),
            ),
          ),
        });
      }),
    ),
    learnings: Object.freeze(
      lines.map((line: unknown) => {
        const text = readNonEmptyString(line);
        if (Array.from(text).length > autonomousSourcingLearningLineMaxLength) {
          fail();
        }
        return text;
      }),
    ),
    learningsVersionId,
  };
}

function readSettle(
  row: Readonly<Record<string, unknown>>,
): SettleAutonomousSourcingJudgementBatchPortResult {
  const outcome = readMember(row.outcome, settleOutcomes);
  if (outcome === "settled" || outcome === "replayed") {
    return Object.freeze({
      batchStatus: readMember(row.batchStatus, batchStatuses),
      hiddenCount: readInteger(row.hiddenCount, 0, maximumRows),
      invalidCount: readInteger(row.invalidCount, 0, maximumRows),
      judgedCount: readInteger(row.judgedCount, 0, maximumRows),
      notJudgedCount: readInteger(row.notJudgedCount, 0, maximumRows),
      outcome,
      queuedCount: readInteger(row.queuedCount, 0, maximumRows),
    });
  }
  for (const key of settleKeys) {
    if (key !== "outcome" && row[key] !== null) fail();
  }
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

function requireText(value: unknown, maximum: number): string {
  if (typeof value !== "string" || value.length < 1 || value.length > maximum) {
    throw new Error();
  }
  return value;
}

function requireReading(
  reading: AutonomousSourcingStoredReading,
): AutonomousSourcingStoredReading {
  const record: Record<string, unknown> = { ...reading };
  if (
    Object.keys(record).sort().join() !==
    "evidence,modelReading,reading,stableKey"
  ) {
    throw new Error();
  }
  const modelReading: AutonomousSourcingReading = requireMember(
    reading.modelReading,
    autonomousSourcingReadings,
  );
  const final: AutonomousSourcingReading = requireMember(
    reading.reading,
    autonomousSourcingReadings,
  );
  // Code may turn a reading into cant_tell and never into anything else.
  if (final !== modelReading && final !== "cant_tell") throw new Error();
  const evidence =
    reading.evidence === null
      ? null
      : requireText(reading.evidence, maximumEvidenceLength);
  if (final !== "cant_tell" && evidence === null) throw new Error();
  return Object.freeze({
    evidence,
    modelReading,
    reading: final,
    stableKey: requireText(reading.stableKey, maximumStableKeyLength),
  });
}

function requireHit(
  hit: AutonomousSourcingStoredAntiPatternHit,
): AutonomousSourcingStoredAntiPatternHit {
  const record: Record<string, unknown> = { ...hit };
  if (Object.keys(record).sort().join() !== "evidence,stableKey") {
    throw new Error();
  }
  return Object.freeze({
    evidence: requireText(hit.evidence, maximumEvidenceLength),
    stableKey: requireText(hit.stableKey, maximumStableKeyLength),
  });
}

const verdictRank = { maybe: 1, no: 0, strong: 2 } as const;

/**
 * The level and fit of a judged row. A level is a ladder value, a fit is one of the four, and a
 * level always comes with a fit that places it: only a fit can be set without a level, because the
 * work dates decided it or nothing did. The fit is null only for a version with no band.
 */
function requireSeniority(
  row: AutonomousSourcingJudgementSettleRow & { status: "judged" },
) {
  const level =
    row.seniorityLevel === null
      ? null
      : requireMember(row.seniorityLevel, roleBrainSeniorityLevels);
  const fit =
    row.seniorityFit === null
      ? null
      : requireMember(row.seniorityFit, autonomousSourcingSeniorityFits);
  if (level !== null && (fit === null || fit === "unknown")) throw new Error();
  return { fit, level };
}

/** One row for the settle door, with the verdict rules checked once more. */
function requireRow(row: AutonomousSourcingJudgementSettleRow) {
  const resultId = requireUuid(row.resultId);
  if (row.status === "invalid") {
    return {
      antiPatternHits: null,
      invalidReason: requireMember(row.invalidReason, invalidReasons),
      modelVerdict: null,
      mustHaveReadings: null,
      reason: null,
      resultId,
      seniorityFit: null,
      seniorityLevel: null,
      status: "invalid" as const,
      verdict: null,
    };
  }
  if (row.status !== "judged") throw new Error();
  const modelVerdict = requireMember(
    row.modelVerdict,
    autonomousSourcingVerdicts,
  );
  const verdict = requireMember(row.verdict, autonomousSourcingVerdicts);
  const readings = row.mustHaveReadings.map(requireReading);
  const hits = row.antiPatternHits.map(requireHit);
  if (
    readings.length > maximumStableKeys ||
    hits.length > maximumItemsPerSection ||
    new Set(readings.map((reading) => reading.stableKey)).size !==
      readings.length ||
    new Set(hits.map((hit) => hit.stableKey)).size !== hits.length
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
  const seniority = requireSeniority(row);
  // A person below or above the band is no, on either side.
  if (
    (seniority.fit === "below" || seniority.fit === "above") &&
    verdict !== "no"
  ) {
    throw new Error();
  }
  if (
    typeof row.reason !== "string" ||
    row.reason.length < 1 ||
    row.reason.length > maximumReasonLength ||
    /[\r\n]/u.test(row.reason)
  ) {
    throw new Error();
  }
  return {
    antiPatternHits: hits,
    invalidReason: null,
    modelVerdict,
    mustHaveReadings: readings,
    reason: row.reason,
    resultId,
    seniorityFit: seniority.fit,
    seniorityLevel: seniority.level,
    status: "judged" as const,
    verdict,
  };
}

/** The operands of one settlement, checked before anything is sent. */
function settleOperands(
  command: SettleAutonomousSourcingJudgementBatchCommand,
) {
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

/** The worker doors around the gate, the claim, the paid attempt and its cost. */
export function createAutonomousSourcingJudgementWorkerRepository(
  execute: AutonomousSourcingJudgementQueryExecutor,
  createError: TriageErrorFactory,
): AutonomousSourcingJudgementWorkerPort {
  const run = async <T>(operation: () => Promise<T>): Promise<T> => {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  };

  return Object.freeze({
    beginAutonomousSourcingJudgementBatch: (
      command: BeginAutonomousSourcingJudgementBatchCommand,
    ) =>
      run(async () => {
        const cycleId = requireUuid(command.cycleId);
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
            opened.rows_json as "rowsJson",
            opened.learnings_version_id as "learningsVersionId",
            opened.learnings_json as "learningsJson",
            opened.examples_json as "examplesJson",
            opened.seniority_band_json as "seniorityBand"
          from private.begin_autonomous_sourcing_judgement_batch_v4(
            ${cycleId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
            ${batchId}::pg_catalog.uuid) as opened
        `;
        return readBegin(readSingleRow(rows, beginKeys));
      }),
    claimAutonomousSourcingJudgementStage: (cycleId: string) =>
      run(async () => {
        const id = requireUuid(cycleId);
        const rows = await execute`
          select claimed.outcome, claimed.claim_token as "claimToken",
            claimed.lease_expires_at as "leaseExpiresAt",
            claimed.pending_json as "pendingJson"
          from private.claim_autonomous_sourcing_judgement_stage(
            ${id}::pg_catalog.uuid) as claimed
        `;
        return readStage(readSingleRow(rows, stageKeys));
      }),
    pinAutonomousSourcingJudgementPrompt: (cycleId: string) =>
      run(async () => {
        const id = requireUuid(cycleId);
        const rows = await execute`
          select pinned.outcome, pinned.prompt_version_id as "promptVersionId"
          from private.pin_autonomous_sourcing_judgement_prompt(
            ${id}::pg_catalog.uuid) as pinned
        `;
        return readPin(readSingleRow(rows, pinKeys));
      }),
    settleAutonomousSourcingJudgementBatch: (
      command: SettleAutonomousSourcingJudgementBatchCommand,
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
          from private.settle_autonomous_sourcing_judgement_batch_v2(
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
