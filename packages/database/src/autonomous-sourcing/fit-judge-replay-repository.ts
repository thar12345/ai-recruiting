import type {
  AutonomousFitJudgeReplayWorkerPort,
  AutonomousFitJudgeReplaySettleRow,
  BeginAutonomousFitJudgeReplayBatchCommand,
  BeginAutonomousFitJudgeReplayBatchPortResult,
  ClaimAutonomousFitJudgeReplayPortResult,
  FinalizeAutonomousFitJudgeReplayPortResult,
  PinAutonomousFitJudgeReplayBriefPortResult,
  SettleAutonomousFitJudgeReplayBatchCommand,
  SettleAutonomousFitJudgeReplayBatchPortResult,
} from "@provena/application";
import {
  autonomousFitJudgeReplayBeginOutcomes,
  autonomousFitJudgeReplayClaimOutcomes,
  autonomousFitJudgeReplayFinalizeOutcomes,
  autonomousFitJudgeReplayInvalidReasons,
  autonomousFitJudgeReplayPinOutcomes,
  autonomousFitJudgeReplaySettleKinds,
  autonomousFitJudgeReplaySettleOutcomes,
  autonomousFitJudgeReplayStopReasons,
  autonomousSourcingFitBases,
  autonomousSourcingFitConfidences,
  autonomousSourcingFitRejectionCodes,
  autonomousSourcingFitRejectionSections,
  autonomousSourcingReadings,
  autonomousSourcingVerdicts,
  type AutonomousFitJudgeReplayBeginOutcome,
} from "@provena/domain";

import {
  fail,
  isRecord,
  normalizeUuidInput,
  readDate,
  readInteger,
  readMember,
  readNullableUuid,
  readSingleRow,
  readUuid,
} from "../triage-repository-values.ts";
import { beginKeys, readBegin } from "./fit-judge-repository.ts";

export type AutonomousFitJudgeReplayQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

/*
 * The worker doors of a fit judge replay. Every answer is read with exact keys and closed
 * vocabularies, so a database revision this adapter was not written for is refused instead of
 * half-read. Identifiers are normalized before any query, and nothing here logs or echoes a row: a
 * profile and a brief are free text. The begin door's admitted columns are the engine's fit judge's own,
 * read by its reader. The row sent to the settle door is built by a strict writer that has no place
 * for a quote, an inference, a reason or any other text: a row with any other key is never sent. The
 * release and dead letter doors are the batch judge replay's and are not composed here.
 */

const maximumPending = 1_000;
const maximumCostMicroUsd = 1_000_000_000_000;
const maximumTokenCount = 2_000_000_000;
const maximumRejections = 200;
const maximumCount = 1_000;

const claimKeys = [
  "outcome",
  "claimToken",
  "leaseExpiresAt",
  "roleId",
  "briefId",
  "pendingJson",
] as const;
const pendingKeys = [
  "batchId",
  "batchIndex",
  "attemptCount",
  "resultId",
] as const;
const pinKeys = ["outcome"] as const;
const settleKeys = [
  "outcome",
  "judgedCount",
  "invalidCount",
  "notReachedCount",
  "batchStatus",
] as const;
const finalizeKeys = [
  "outcome",
  "judgedCount",
  "invalidCount",
  "skippedCount",
  "notReachedCount",
] as const;
const batchStatuses = ["pending", "persisted"] as const;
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
const finalizeStopReasons = [
  "cost_cap_reached",
  "prompt_unavailable",
  "judge_unavailable",
  "rounds_exhausted",
  ...autonomousFitJudgeReplayStopReasons,
] as const;
const beginRefusals = autonomousFitJudgeReplayBeginOutcomes.filter(
  (outcome) => outcome !== "admitted",
) as readonly Exclude<AutonomousFitJudgeReplayBeginOutcome, "admitted">[];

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

function key(value: unknown): string {
  if (typeof value !== "string" || value.length < 1 || value.length > 200) {
    throw new Error();
  }
  return value;
}

function readPending(entry: unknown) {
  if (!isRecord(entry)) fail();
  const keys = Object.keys(entry).sort();
  if (keys.join(",") !== [...pendingKeys].sort().join(",")) fail();
  return Object.freeze({
    attemptCount: readInteger(entry.attemptCount, 0, 1),
    batchId: readUuid(entry.batchId),
    batchIndex: readInteger(entry.batchIndex, 0, maximumPending),
    resultId: readUuid(entry.resultId),
  });
}

function readClaim(
  row: Readonly<Record<string, unknown>>,
): ClaimAutonomousFitJudgeReplayPortResult {
  const outcome = readMember(
    row.outcome,
    autonomousFitJudgeReplayClaimOutcomes,
  );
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
      new Set(pending.map((entry) => entry.batchIndex)).size !==
        pending.length ||
      new Set(pending.map((entry) => entry.resultId)).size !== pending.length
    ) {
      fail();
    }
    return Object.freeze({
      briefId: readNullableUuid(row.briefId),
      claimToken: readUuid(row.claimToken),
      leaseExpiresAt: readDate(row.leaseExpiresAt).toISOString(),
      outcome,
      pending: Object.freeze(pending),
      roleId: readUuid(row.roleId),
    });
  }
  if (
    row.claimToken !== null ||
    row.pendingJson !== null ||
    row.roleId !== null ||
    row.briefId !== null
  ) {
    fail();
  }
  if (outcome === "busy") {
    return Object.freeze({
      outcome,
      retryAt: readDate(row.leaseExpiresAt).toISOString(),
    });
  }
  if (row.leaseExpiresAt !== null) fail();
  return Object.freeze({ outcome });
}

function readPin(
  row: Readonly<Record<string, unknown>>,
): PinAutonomousFitJudgeReplayBriefPortResult {
  return Object.freeze({
    outcome: readMember(row.outcome, autonomousFitJudgeReplayPinOutcomes),
  });
}

function readBeginRow(
  row: Readonly<Record<string, unknown>>,
): BeginAutonomousFitJudgeReplayBatchPortResult {
  if (row.outcome !== "admitted") {
    const outcome = readMember(row.outcome, beginRefusals);
    for (const name of beginKeys) {
      if (name !== "outcome" && row[name] !== null) fail();
    }
    return Object.freeze({ outcome });
  }
  const admitted = readBegin(row);
  if (admitted.outcome !== "admitted") fail();
  return admitted;
}

function readSettle(
  row: Readonly<Record<string, unknown>>,
): SettleAutonomousFitJudgeReplayBatchPortResult {
  const outcome = readMember(
    row.outcome,
    autonomousFitJudgeReplaySettleOutcomes,
  );
  if (outcome !== "settled" && outcome !== "replayed") {
    for (const name of settleKeys) {
      if (name !== "outcome" && row[name] !== null) fail();
    }
    return Object.freeze({ outcome });
  }
  return Object.freeze({
    batchStatus: readMember(row.batchStatus, batchStatuses),
    invalidCount: readInteger(row.invalidCount, 0, 1),
    judgedCount: readInteger(row.judgedCount, 0, 1),
    notReachedCount: readInteger(row.notReachedCount, 0, 1),
    outcome,
  });
}

function readFinalize(
  row: Readonly<Record<string, unknown>>,
): FinalizeAutonomousFitJudgeReplayPortResult {
  const outcome = readMember(
    row.outcome,
    autonomousFitJudgeReplayFinalizeOutcomes,
  );
  if (outcome !== "finalized" && outcome !== "replayed") {
    for (const name of finalizeKeys) {
      if (name !== "outcome" && row[name] !== null) fail();
    }
    return Object.freeze({ outcome });
  }
  return Object.freeze({
    invalidCount: readInteger(row.invalidCount, 0, maximumCount),
    judgedCount: readInteger(row.judgedCount, 0, maximumCount),
    notReachedCount: readInteger(row.notReachedCount, 0, maximumCount),
    outcome,
    skippedCount: readInteger(row.skippedCount, 0, maximumCount),
  });
}

/** The row the settle door reads: exactly its keys, in a fixed shape, from the command's values. */
function requireRow(
  row: AutonomousFitJudgeReplaySettleRow,
): Readonly<Record<string, unknown>> {
  const turns = requireCount(row.turns, 2);
  if (turns < 1) throw new Error();
  if (row.status === "invalid") {
    return {
      invalidReason: requireMember(
        row.invalidReason,
        autonomousFitJudgeReplayInvalidReasons,
      ),
      resultId: requireUuid(row.resultId),
      status: "invalid",
      turns,
    };
  }
  if (row.status !== "judged") throw new Error();
  return {
    antiPatternHitKeys: row.antiPatternHitKeys.map(key),
    confidence: requireMember(row.confidence, autonomousSourcingFitConfidences),
    fitRank: requireCount(row.fitRank, 20),
    modelVerdict: requireMember(row.modelVerdict, autonomousSourcingVerdicts),
    mustHaves: row.mustHaves.map((reading) => ({
      basis: requireMember(reading.basis, autonomousSourcingFitBases),
      key: key(reading.key),
      reading: requireMember(reading.reading, autonomousSourcingReadings),
    })),
    resultId: requireUuid(row.resultId),
    status: "judged",
    turns,
    verdict: requireMember(row.verdict, autonomousSourcingVerdicts),
  };
}

function settleOperands(command: SettleAutonomousFitJudgeReplayBatchCommand) {
  const kind = requireMember(command.kind, autonomousFitJudgeReplaySettleKinds);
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
 * The worker doors of a fit judge replay: claim it, pin the Role's brief, admit a call, settle it and
 * finalize the replay. The claim token a step holds is passed in and not kept here.
 */
export function createAutonomousFitJudgeReplayWorkerRepository(
  execute: AutonomousFitJudgeReplayQueryExecutor,
  createError: () => Error,
): Omit<
  AutonomousFitJudgeReplayWorkerPort,
  "deadLetterAutonomousJudgeReplay" | "releaseAutonomousJudgeReplay"
> {
  const run = async <T>(operation: () => Promise<T>): Promise<T> => {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  };

  return Object.freeze({
    beginAutonomousFitJudgeReplayBatch: (
      command: BeginAutonomousFitJudgeReplayBatchCommand,
    ) =>
      run(async () => {
        const replayId = requireUuid(command.replayId);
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
          from private.begin_autonomous_sourcing_fit_judge_replay_batch(
            ${replayId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
            ${batchId}::pg_catalog.uuid, ${repairOf}::pg_catalog.uuid) as opened
        `;
        return readBeginRow(readSingleRow(rows, beginKeys));
      }),
    claimAutonomousFitJudgeReplay: (replayId: string) =>
      run(async () => {
        const id = requireUuid(replayId);
        const rows = await execute`
          select claimed.outcome, claimed.claim_token as "claimToken",
            claimed.lease_expires_at as "leaseExpiresAt", claimed.role_id as "roleId",
            claimed.brief_id as "briefId", claimed.pending_json as "pendingJson"
          from private.claim_autonomous_sourcing_fit_judge_replay(
            ${id}::pg_catalog.uuid) as claimed
        `;
        return readClaim(readSingleRow(rows, claimKeys));
      }),
    finalizeAutonomousFitJudgeReplay: (
      command: Readonly<{
        replayId: string;
        claimToken: string;
        stopReason: string | null;
      }>,
    ) =>
      run(async () => {
        const replayId = requireUuid(command.replayId);
        const claimToken = requireUuid(command.claimToken);
        const stopReason =
          command.stopReason === null
            ? null
            : requireMember(command.stopReason, finalizeStopReasons);
        const rows = await execute`
          select finalized.outcome, finalized.judged_count as "judgedCount",
            finalized.invalid_count as "invalidCount",
            finalized.skipped_count as "skippedCount",
            finalized.not_reached_count as "notReachedCount"
          from private.finalize_autonomous_sourcing_fit_judge_replay(
            ${replayId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
            ${stopReason}::pg_catalog.text) as finalized
        `;
        return readFinalize(readSingleRow(rows, finalizeKeys));
      }),
    pinAutonomousFitJudgeReplayBrief: (
      command: Readonly<{
        replayId: string;
        claimToken: string;
        briefId: string;
      }>,
    ) =>
      run(async () => {
        const replayId = requireUuid(command.replayId);
        const claimToken = requireUuid(command.claimToken);
        const briefId = requireUuid(command.briefId);
        const rows = await execute`
          select pinned.outcome
          from private.pin_autonomous_sourcing_fit_judge_replay_brief(
            ${replayId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
            ${briefId}::pg_catalog.uuid) as pinned
        `;
        return readPin(readSingleRow(rows, pinKeys));
      }),
    settleAutonomousFitJudgeReplayBatch: (
      command: SettleAutonomousFitJudgeReplayBatchCommand,
    ) =>
      run(async () => {
        const operands = settleOperands(command);
        const rows = await execute`
          select settled.outcome, settled.judged_count as "judgedCount",
            settled.invalid_count as "invalidCount",
            settled.not_reached_count as "notReachedCount",
            settled.batch_status as "batchStatus"
          from private.settle_autonomous_sourcing_fit_judge_replay_batch(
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
