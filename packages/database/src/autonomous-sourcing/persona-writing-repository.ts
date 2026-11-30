import type {
  AutonomousSourcingPersonaWritingWorkerPort,
  AutonomousSourcingRolePersonaWriterRefusal,
  BeginAutonomousSourcingPersonaWritingAttemptResult,
  ClaimAutonomousSourcingPersonaWritingResult,
  CompleteAutonomousSourcingPersonaWritingCommand,
  CompleteAutonomousSourcingPersonaWritingResult,
  DeadLetterAutonomousSourcingPersonaWritingResult,
  FailAutonomousSourcingPersonaWritingResult,
  LoadAutonomousSourcingPersonaRunLessonPersonasResult,
  RecordAutonomousSourcingPersonaWritingAttemptCommand,
  RecordAutonomousSourcingPersonaWritingAttemptResult,
  RequestAutonomousSourcingPersonaWritingCommand,
  RequestAutonomousSourcingPersonaWritingResult,
} from "@provena/application";
import {
  autonomousSourcingPersonaRunFailureReasons,
  autonomousSourcingPersonaRunStatuses,
  autonomousSourcingPersonaRunTriggers,
} from "@provena/domain";

import {
  fail,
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
} from "../triage-repository-values.ts";
import { readAutonomousSourcingPersonaRunInputs } from "./role-persona-repository.ts";

export type AutonomousSourcingPersonaWritingQueryExecutor = TriageQueryExecutor;

/*
 * Every result is read with exact keys and closed vocabularies, so a database revision this
 * adapter was not written for is refused instead of half-read. Identifiers are normalized before
 * any query, and nothing here logs or echoes a row, because the inputs, the answer and the
 * refusals of the writer hold brief, company, lesson and persona text that can name people. This
 * package does not import `@provena/contracts`, so the shapes are checked here.
 */

const requestOutcomes = [
  "queued",
  "replayed",
  "ended",
  "run_open",
  "cycle_ended",
  "idempotency_conflict",
  "invalid_request",
  "role_not_found",
  "role_inactive",
  "not_role_personas",
] as const;
const claimOutcomes = ["claimed", "busy", "stale", "not_found"] as const;
const beginOutcomes = [
  "admitted",
  "not_enabled",
  "role_inactive",
  "cycle_ended",
  "prompt_unavailable",
  "cycle_cap_reached",
  "monthly_cap_reached",
  "attempts_exhausted",
  "stale",
  "invalid_request",
  "not_found",
] as const;
const recordOutcomes = [
  "retry",
  "failed",
  "replayed",
  "stale",
  "invalid_request",
  "not_found",
] as const;
const completeOutcomes = [
  "completed",
  "replayed",
  "stale",
  "completion_refused",
  "invalid_request",
  "not_found",
] as const;
const failOutcomes = [
  "failed",
  "replayed",
  "stale",
  "not_found",
  "invalid_request",
] as const;
const lessonPersonaOutcomes = [
  "loaded",
  "not_found",
  "invalid_request",
] as const;
const lessonPersonaKeys = ["outcome", "lessonsJson"] as const;
const lessonEntryKeys = ["ref", "personaId"] as const;
// A lessons version holds at most 50 lines, and the writer's input refs them `l1` to `l50`.
const maximumLessons = 50;
const lessonRefPattern = /^l[1-9][0-9]?$/u;
const deadLetterOutcomes = [
  "dead_lettered",
  "replayed",
  "busy",
  "not_found",
] as const;
const reasoningEfforts = ["minimal", "low", "medium", "high"] as const;
const recordedOutcomes = [
  "refused",
  "provider_failed",
  "agent_unavailable",
] as const;
const providerFailureCodes = [
  "provider_rate_limited",
  "provider_refused",
  "provider_timeout",
  "provider_unavailable",
  "provider_unknown_failure",
  "provider_incomplete",
] as const;
const agentUnavailableCodes = [
  "configuration_unavailable",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_permission_denied",
] as const;
const failureCodes = [
  "not_enabled",
  "role_inactive",
  "cycle_ended",
  "prompt_unavailable",
  "cycle_cap_reached",
  "monthly_cap_reached",
  "attempt_interrupted",
] as const;

const maximumTokenCount = 2_000_000_000;
const maximumCostMicroUsd = 1_000_000_000_000;
const maximumJsonLength = 1_000_000;
const maximumRefusals = 50;
const maximumWrites = 30;
const attemptsMaximum = 2;
const reasonPattern = /^[a-z_]{1,40}$/u;
const pathPattern = /^[A-Za-z0-9_.[\]]{1,120}$/u;

const requestKeys = ["outcome", "runId", "runStatus", "failureReason"] as const;
const claimKeys = [
  "outcome",
  "claimToken",
  "leaseExpiresAt",
  "attemptCount",
  "roleId",
] as const;
const beginKeys = [
  "outcome",
  "aiRunId",
  "attemptNumber",
  "promptVersionId",
  "model",
  "promptTemplate",
  "outputSchemaJson",
  "reasoningEffort",
  "inputsJson",
  "repairJson",
] as const;
const repairKeys = ["previousAnswer", "refusals"] as const;
const refusalKeys = ["reason", "path"] as const;
const recordKeys = ["outcome", "errorCode"] as const;
const completeKeys = [
  "outcome",
  "personasWritten",
  "personasKept",
  "personasRetired",
] as const;
const deadLetterKeys = ["outcome", "retryAt"] as const;
const countMaximum = 32767;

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

function requireUuidList(values: readonly string[], maximum: number): string[] {
  if (values.length > maximum) throw new Error();
  return values.map(requireUuid);
}

function requireRefusals(
  refusals: readonly AutonomousSourcingRolePersonaWriterRefusal[],
): readonly Readonly<{ reason: string; path: string }>[] {
  if (refusals.length > maximumRefusals) throw new Error();
  return refusals.map((refusal) => {
    if (
      typeof refusal.reason !== "string" ||
      typeof refusal.path !== "string" ||
      !reasonPattern.test(refusal.reason) ||
      !pathPattern.test(refusal.path)
    ) {
      throw new Error();
    }
    return { path: refusal.path, reason: refusal.reason };
  });
}

/** The answer as JSON text: an object or nothing, and not more than the database keeps. */
function answerText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "object" || Array.isArray(value)) throw new Error();
  const text = JSON.stringify(value);
  if (text.length > maximumJsonLength) throw new Error();
  return text;
}

function costOperands(
  cost: RecordAutonomousSourcingPersonaWritingAttemptCommand["cost"],
) {
  const status = requireMember(cost.status, [
    "calculated",
    "unpriced",
    "unknown",
  ] as const);
  return {
    costMicroUsd:
      cost.status === "calculated"
        ? requireCount(cost.costMicroUsd, maximumCostMicroUsd)
        : null,
    costStatus: status,
  };
}

/** The operands of one record, checked before anything is sent. */
function recordOperands(
  command: RecordAutonomousSourcingPersonaWritingAttemptCommand,
) {
  const outcome = requireMember(command.outcome, recordedOutcomes);
  const errorCode =
    command.errorCode === null
      ? null
      : requireMember(command.errorCode, [
          ...providerFailureCodes,
          ...agentUnavailableCodes,
        ] as const);
  // A code goes with a provider failure or an agent that is not available, and the code must be
  // one of that kind, so the door never has to guess which one a caller meant.
  if (
    (errorCode !== null) !==
    (outcome === "provider_failed" || outcome === "agent_unavailable")
  ) {
    throw new Error();
  }
  if (
    outcome === "agent_unavailable" &&
    !(agentUnavailableCodes as readonly string[]).includes(errorCode ?? "")
  ) {
    throw new Error();
  }
  if (
    outcome === "provider_failed" &&
    !(providerFailureCodes as readonly string[]).includes(errorCode ?? "")
  ) {
    throw new Error();
  }
  const refusals = requireRefusals(command.refusals);
  // A refused answer lists what was refused; every other outcome has no answer and no refusal.
  if (
    (outcome === "refused") !== refusals.length > 0 ||
    (outcome !== "refused" && command.answer !== null)
  ) {
    throw new Error();
  }
  return {
    aiRunId: requireUuid(command.aiRunId),
    answerJson: answerText(command.answer),
    ...costOperands(command.cost),
    errorCode,
    inputTokenCount: requireCount(command.inputTokenCount, maximumTokenCount),
    outcome,
    outputTokenCount: requireCount(command.outputTokenCount, maximumTokenCount),
    refusalsJson: outcome === "refused" ? JSON.stringify(refusals) : null,
    runId: requireUuid(command.runId),
  };
}

/** The operands of one completion, checked before anything is sent. */
function completeOperands(
  command: CompleteAutonomousSourcingPersonaWritingCommand,
) {
  if (command.writes.length > maximumWrites) throw new Error();
  const answer = answerText(command.answer);
  if (answer === null) throw new Error();
  const writes = command.writes.map((write) => ({
    label: write.label,
    personaId: write.personaId === null ? null : requireUuid(write.personaId),
    rationale: write.rationale,
    spec: write.spec,
  }));
  return {
    aiRunId: requireUuid(command.aiRunId),
    answerJson: answer,
    claimToken: requireUuid(command.claimToken),
    ...costOperands(command.cost),
    inputTokenCount: requireCount(command.inputTokenCount, maximumTokenCount),
    outputTokenCount: requireCount(command.outputTokenCount, maximumTokenCount),
    retired: requireUuidList(command.retiredPersonaIds, maximumWrites),
    runId: requireUuid(command.runId),
    uncovered: requireUuidList(command.uncoveredTargetCompanyIds, 200),
    writesJson: JSON.stringify(writes),
  };
}

function readRequest(
  value: unknown,
): RequestAutonomousSourcingPersonaWritingResult {
  const row = readSingleRow(value, requestKeys);
  const outcome = readMember(row.outcome, requestOutcomes);
  if (outcome === "queued" || outcome === "replayed") {
    // A run asked for is writing and has no failure.
    if (row.runStatus !== "writing" || row.failureReason !== null) fail();
    return Object.freeze({ outcome, runId: readUuid(row.runId) });
  }
  if (outcome === "ended") {
    const runStatus = readMember(
      row.runStatus,
      autonomousSourcingPersonaRunStatuses,
    );
    const failureReason = readNullableMember(
      row.failureReason,
      autonomousSourcingPersonaRunFailureReasons,
    );
    if (
      runStatus === "writing" ||
      (runStatus === "failed") !== (failureReason !== null)
    ) {
      fail();
    }
    return Object.freeze({
      failureReason,
      outcome,
      runId: readUuid(row.runId),
      runStatus,
    });
  }
  if (row.runStatus !== null || row.failureReason !== null) fail();
  if (outcome === "run_open") {
    return Object.freeze({ outcome, runId: readUuid(row.runId) });
  }
  if (row.runId !== null) fail();
  return Object.freeze({ outcome });
}

function readClaim(
  value: unknown,
): ClaimAutonomousSourcingPersonaWritingResult {
  const row = readSingleRow(value, claimKeys);
  const outcome = readMember(row.outcome, claimOutcomes);
  if (outcome === "claimed") {
    return Object.freeze({
      attemptCount: readInteger(row.attemptCount, 0, attemptsMaximum),
      claimToken: readUuid(row.claimToken),
      leaseExpiresAt: readDate(row.leaseExpiresAt).toISOString(),
      outcome,
      roleId: readUuid(row.roleId),
    });
  }
  if (row.claimToken !== null) fail();
  if (outcome === "busy") {
    // The attempts made so far and the Role are read and bounded, though a busy claim has nothing
    // to do with them.
    readInteger(row.attemptCount, 0, attemptsMaximum);
    readUuid(row.roleId);
    return Object.freeze({
      outcome,
      retryAt: readDate(row.leaseExpiresAt).toISOString(),
    });
  }
  if (
    row.leaseExpiresAt !== null ||
    row.attemptCount !== null ||
    row.roleId !== null
  ) {
    fail();
  }
  return Object.freeze({ outcome });
}

function readRepair(value: unknown): Readonly<{
  previousAnswer: unknown;
  refusals: readonly AutonomousSourcingRolePersonaWriterRefusal[];
}> {
  const record = readRecord(value, repairKeys);
  const answer: unknown = record.previousAnswer;
  if (
    answer !== null &&
    (typeof answer !== "object" ||
      Array.isArray(answer) ||
      JSON.stringify(answer).length > maximumJsonLength)
  ) {
    fail();
  }
  if (
    !Array.isArray(record.refusals) ||
    record.refusals.length < 1 ||
    record.refusals.length > maximumRefusals
  ) {
    fail();
  }
  const refusals = (record.refusals as readonly unknown[]).map((entry) => {
    const refusal = readRecord(entry, refusalKeys);
    const reason = readNonEmptyString(refusal.reason);
    const path = readNonEmptyString(refusal.path);
    if (!reasonPattern.test(reason) || !pathPattern.test(path)) fail();
    return Object.freeze({
      path,
      // The database stored it under the same pattern the application's reasons follow.
      reason: reason as AutonomousSourcingRolePersonaWriterRefusal["reason"],
    });
  });
  return Object.freeze({
    previousAnswer: answer,
    refusals: Object.freeze(refusals),
  });
}

function readBegin(
  value: unknown,
  runId: string,
): BeginAutonomousSourcingPersonaWritingAttemptResult {
  const row = readSingleRow(value, beginKeys);
  const outcome = readMember(row.outcome, beginOutcomes);
  if (outcome !== "admitted") {
    for (const key of beginKeys) {
      if (key !== "outcome" && row[key] !== null) fail();
    }
    return Object.freeze({ outcome });
  }
  const schema = row.outputSchemaJson;
  if (typeof schema !== "object" || schema === null || Array.isArray(schema)) {
    fail();
  }
  const attemptNumber = readInteger(row.attemptNumber, 1, attemptsMaximum);
  // Only the second attempt is a repair turn.
  if (attemptNumber === 1 && row.repairJson !== null) fail();
  return Object.freeze({
    aiRunId: readUuid(row.aiRunId),
    attemptNumber: attemptNumber as 1 | 2,
    inputs: readAutonomousSourcingPersonaRunInputs(row.inputsJson, runId, null),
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
    repair: row.repairJson === null ? null : readRepair(row.repairJson),
  });
}

function readRecordResult(
  value: unknown,
): RecordAutonomousSourcingPersonaWritingAttemptResult {
  const row = readSingleRow(value, recordKeys);
  const outcome = readMember(row.outcome, recordOutcomes);
  if (outcome === "failed") {
    return Object.freeze({
      errorCode: readMember(
        row.errorCode,
        autonomousSourcingPersonaRunFailureReasons,
      ),
      outcome,
    });
  }
  if (row.errorCode !== null) fail();
  return Object.freeze({ outcome });
}

function readComplete(
  value: unknown,
): CompleteAutonomousSourcingPersonaWritingResult {
  const row = readSingleRow(value, completeKeys);
  const outcome = readMember(row.outcome, completeOutcomes);
  if (outcome === "completed" || outcome === "replayed") {
    return Object.freeze({
      outcome,
      personasKept: readInteger(row.personasKept, 0, countMaximum),
      personasRetired: readInteger(row.personasRetired, 0, countMaximum),
      personasWritten: readInteger(row.personasWritten, 0, countMaximum),
    });
  }
  if (
    row.personasWritten !== null ||
    row.personasKept !== null ||
    row.personasRetired !== null
  ) {
    fail();
  }
  return Object.freeze({ outcome });
}

function readFail(value: unknown): FailAutonomousSourcingPersonaWritingResult {
  const row = readSingleRow(value, ["outcome"] as const);
  return Object.freeze({ outcome: readMember(row.outcome, failOutcomes) });
}

function readDeadLetter(
  value: unknown,
): DeadLetterAutonomousSourcingPersonaWritingResult {
  const row = readSingleRow(value, deadLetterKeys);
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

/**
 * The persona each lesson of a run's lessons version is about, by the ref the writer's own input gives
 * the lesson. Only the lessons that have a persona are listed, each ref once.
 */
function readLessonPersonas(
  value: unknown,
): LoadAutonomousSourcingPersonaRunLessonPersonasResult {
  const row = readSingleRow(value, lessonPersonaKeys);
  const outcome = readMember(row.outcome, lessonPersonaOutcomes);
  if (outcome !== "loaded") {
    if (row.lessonsJson !== null) fail();
    return Object.freeze({ outcome });
  }
  const list = row.lessonsJson;
  if (!Array.isArray(list) || list.length > maximumLessons) fail();
  const seen = new Set<string>();
  return Object.freeze({
    lessons: Object.freeze(
      list.map((entry: unknown) => {
        const lesson = readRecord(entry, lessonEntryKeys);
        const ref = readNonEmptyString(lesson.ref);
        if (!lessonRefPattern.test(ref) || seen.has(ref)) fail();
        seen.add(ref);
        return Object.freeze({ personaId: readUuid(lesson.personaId), ref });
      }),
    ),
    outcome,
  });
}

/**
 * The worker doors of a persona-writing run: request, claim, begin an attempt, record an attempt
 * that gave no usable answer, complete, fail and dead-letter. The doors keep an answer only after
 * the store's own checks, and nothing here sends a brief, a company, a lesson or a persona text
 * anywhere but to a door.
 */
export function createAutonomousSourcingPersonaWritingRepository(
  execute: AutonomousSourcingPersonaWritingQueryExecutor,
  createError: TriageErrorFactory,
): Omit<
  AutonomousSourcingPersonaWritingWorkerPort,
  "loadAutonomousSourcingPersonaRunFeedback"
> {
  const run = async <T>(operation: () => Promise<T>): Promise<T> => {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  };

  return Object.freeze({
    beginAutonomousSourcingPersonaWritingAttempt: (
      command: Readonly<{ runId: string; claimToken: string }>,
    ) =>
      run(async () => {
        const runId = requireUuid(command.runId);
        const claimToken = requireUuid(command.claimToken);
        const rows = await execute`
          select begun.outcome, begun.ai_run_id as "aiRunId",
            begun.attempt_number as "attemptNumber",
            begun.prompt_version_id as "promptVersionId", begun.model,
            begun.prompt_template as "promptTemplate",
            begun.output_schema_json as "outputSchemaJson",
            begun.reasoning_effort as "reasoningEffort",
            begun.inputs_json as "inputsJson", begun.repair_json as "repairJson"
          from private.begin_autonomous_sourcing_persona_writing_attempt(
            ${runId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid) as begun
        `;
        return readBegin(rows, runId);
      }),
    claimAutonomousSourcingPersonaWriting: (runId: string) =>
      run(async () => {
        const id = requireUuid(runId);
        const rows = await execute`
          select claimed.outcome, claimed.claim_token as "claimToken",
            claimed.lease_expires_at as "leaseExpiresAt",
            claimed.attempt_count as "attemptCount", claimed.role_id as "roleId"
          from private.claim_autonomous_sourcing_persona_writing(
            ${id}::pg_catalog.uuid) as claimed
        `;
        return readClaim(rows);
      }),
    completeAutonomousSourcingPersonaWriting: (
      command: CompleteAutonomousSourcingPersonaWritingCommand,
    ) =>
      run(async () => {
        const operands = completeOperands(command);
        const rows = await execute`
          select completed.outcome, completed.personas_written as "personasWritten",
            completed.personas_kept as "personasKept",
            completed.personas_retired as "personasRetired"
          from private.complete_autonomous_sourcing_persona_writing(
            ${operands.runId}::pg_catalog.uuid,
            ${operands.claimToken}::pg_catalog.uuid,
            ${operands.aiRunId}::pg_catalog.uuid,
            ${operands.answerJson}::pg_catalog.jsonb,
            ${operands.writesJson}::pg_catalog.jsonb,
            ${operands.retired}::pg_catalog.uuid[],
            ${operands.uncovered}::pg_catalog.uuid[],
            ${operands.inputTokenCount}::pg_catalog.int4,
            ${operands.outputTokenCount}::pg_catalog.int4,
            ${operands.costMicroUsd}::pg_catalog.int8,
            ${operands.costStatus}::pg_catalog.text) as completed
        `;
        return readComplete(rows);
      }),
    loadAutonomousSourcingPersonaRunLessonPersonas: (runId: string) =>
      run(async () => {
        const id = requireUuid(runId);
        const rows = await execute`
          select loaded.outcome, loaded.lessons_json as "lessonsJson"
          from private.load_autonomous_sourcing_persona_run_lesson_personas(
            ${id}::pg_catalog.uuid) as loaded
        `;
        return readLessonPersonas(rows);
      }),
    deadLetterAutonomousSourcingPersonaWriting: (runId: string) =>
      run(async () => {
        const id = requireUuid(runId);
        const rows = await execute`
          select dead_lettered.outcome, dead_lettered.retry_at as "retryAt"
          from private.dead_letter_autonomous_sourcing_persona_writing(
            ${id}::pg_catalog.uuid) as dead_lettered
        `;
        return readDeadLetter(rows);
      }),
    failAutonomousSourcingPersonaWriting: (
      command: Readonly<{
        runId: string;
        claimToken: string;
        failureReason: (typeof failureCodes)[number];
      }>,
    ) =>
      run(async () => {
        const runId = requireUuid(command.runId);
        const claimToken = requireUuid(command.claimToken);
        const failureReason = requireMember(
          command.failureReason,
          failureCodes,
        );
        const rows = await execute`
          select failed.outcome
          from private.fail_autonomous_sourcing_persona_writing(
            ${runId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
            ${failureReason}::pg_catalog.text) as failed
        `;
        return readFail(rows);
      }),
    recordAutonomousSourcingPersonaWritingAttempt: (
      command: RecordAutonomousSourcingPersonaWritingAttemptCommand,
    ) =>
      run(async () => {
        const operands = recordOperands(command);
        const rows = await execute`
          select recorded.outcome, recorded.error_code as "errorCode"
          from private.record_autonomous_sourcing_persona_writing_attempt(
            ${operands.runId}::pg_catalog.uuid,
            ${operands.aiRunId}::pg_catalog.uuid,
            ${operands.outcome}::pg_catalog.text,
            ${operands.errorCode}::pg_catalog.text,
            ${operands.answerJson}::pg_catalog.jsonb,
            ${operands.refusalsJson}::pg_catalog.jsonb,
            ${operands.inputTokenCount}::pg_catalog.int4,
            ${operands.outputTokenCount}::pg_catalog.int4,
            ${operands.costMicroUsd}::pg_catalog.int8,
            ${operands.costStatus}::pg_catalog.text) as recorded
        `;
        return readRecordResult(rows);
      }),
    requestAutonomousSourcingPersonaWriting: (
      command: RequestAutonomousSourcingPersonaWritingCommand,
    ) =>
      run(async () => {
        const roleId = requireUuid(command.roleId);
        const requestKey = requireUuid(command.requestKey);
        const cycleId = requireUuid(command.cycleId);
        const briefId = requireUuid(command.briefId);
        const correlationId = requireUuid(command.correlationId);
        const requestedBy =
          command.requestedByMemberId === null
            ? null
            : requireUuid(command.requestedByMemberId);
        const trigger = requireMember(
          command.trigger,
          autonomousSourcingPersonaRunTriggers,
        );
        if ((trigger === "member_request") !== (requestedBy !== null)) {
          throw new Error();
        }
        const rows = await execute`
          select requested.outcome, requested.run_id as "runId",
            requested.run_status as "runStatus",
            requested.failure_reason as "failureReason"
          from private.request_autonomous_sourcing_persona_writing(
            ${roleId}::pg_catalog.uuid, ${requestKey}::pg_catalog.uuid,
            ${trigger}::pg_catalog.text, ${cycleId}::pg_catalog.uuid,
            ${briefId}::pg_catalog.uuid, ${requestedBy}::pg_catalog.uuid,
            ${correlationId}::pg_catalog.uuid) as requested
        `;
        return readRequest(rows);
      }),
  });
}
