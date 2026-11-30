import type {
  AutonomousSourcingActor,
  AutonomousSourcingMovePendingResult,
  AutonomousSourcingMoveReadQueryPort,
  AutonomousSourcingMoveReadView,
  AutonomousSourcingMoveReadWorkerPort,
  AutonomousSourcingMoveSignalRequest,
  AutonomousSourcingMoveSignals,
  AutonomousSourcingMoveSignalSource,
  BeginAutonomousSourcingMoveReadCommand,
  BeginAutonomousSourcingMoveReadPortResult,
  CloseAutonomousSourcingMoveReadStagePortResult,
  LoadAutonomousSourcingMoveReadsPortResult,
  LoadAutonomousSourcingMoveReadStagePortResult,
  SettleAutonomousSourcingMoveReadCommand,
  SettleAutonomousSourcingMoveReadPortResult,
} from "@provena/application";
import {
  areAutonomousSourcingMoveFactsValid,
  autonomousSourcingMoveBand,
  autonomousSourcingMoveBands,
  autonomousSourcingMoveDirections,
  autonomousSourcingMoveReadBeginOutcomes,
  autonomousSourcingMoveReadCloseOutcomes,
  autonomousSourcingMoveReadInvalidReasons,
  autonomousSourcingMoveReadSettleKinds,
  autonomousSourcingMoveReadSettleOutcomes,
  autonomousSourcingMoveReadSignalOutcomes,
  autonomousSourcingMoveReadSkipReasons,
  autonomousSourcingMoveReadStageOutcomes,
  autonomousSourcingMoveReadStatuses,
  autonomousSourcingMoveReadWebOutcomes,
  autonomousSourcingMoveSignalKinds,
  autonomousSourcingMoveStrengths,
  isAutonomousSourcingMoveFact,
  type AutonomousSourcingMoveCompanyEvent,
  type AutonomousSourcingMoveFact,
  type AutonomousSourcingMoveHeadcountPoint,
} from "@provena/domain";

import {
  fail,
  isRecord,
  normalizeUuidInput,
  readInteger,
  readMember,
  readNullableMember,
  readRecord,
  readSingleRow,
  readUuid,
} from "../triage-repository-values.ts";

export type AutonomousSourcingMoveReadQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

/*
 * Every answer is read with exact keys and closed vocabularies, so a database revision this adapter
 * was not written for is refused instead of half-read. Identifiers are normalized before any query,
 * and nothing here logs or echoes a row: facts, factors and a summary are derived from a person's
 * profile. This package does not import `@provena/contracts`, so the answer sent to the settle door
 * is built by a strict writer of its own, which sends exactly the keys the door reads and no other.
 */

const maximumPending = 50;
const maximumRemaining = 1_000_000;
const maximumEmploymentEntries = 20;
const maximumCostMicroUsd = 1_000_000_000_000;
const maximumTokenCount = 2_000_000_000;
const maximumReads = 200;
const reasoningEfforts = ["minimal", "low", "medium", "high"] as const;
const settledStatuses = [
  ...autonomousSourcingMoveReadStatuses,
] as typeof autonomousSourcingMoveReadStatuses;
const webStatuses = [
  "scored",
  "not_enough_data",
  "invalid",
  "skipped",
] as const;
const notAvailableReasons = [
  "not_enough_data",
  "invalid",
  "redacted",
  ...autonomousSourcingMoveReadSkipReasons,
] as const;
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
const isoDatePattern = /^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/u;
const roundTokenPattern = /^[a-z0-9][a-z0-9_]{0,79}$/u;

const stageKeys = [
  "outcome",
  "enabled",
  "promptVersionId",
  "pendingJson",
  "remainingCount",
] as const;
const pendingKeys = ["resultId", "personId", "profile"] as const;
const profileKeys = [
  "schemaVersion",
  "currentEmployment",
  "pastEmployment",
] as const;
const employmentKeys = [
  "companyId",
  "providerCompanyId",
  "startDate",
  "endDate",
  "title",
] as const;
const dateKeys = ["precision", "value"] as const;
const beginKeys = [
  "outcome",
  "moveReadId",
  "aiRunId",
  "attemptNumber",
  "promptVersionId",
  "model",
  "promptTemplate",
  "outputSchemaJson",
  "reasoningEffort",
  "factsJson",
] as const;
const settleKeys = ["outcome", "status"] as const;
const closeKeys = ["outcome", "skippedCount"] as const;
const signalKeys = ["outcome", "asOf", "companyJson"] as const;
const companyKeys = ["headcount", "lastRound", "events", "openness"] as const;
const headcountKeys = [
  "latest",
  "sixMonthsBefore",
  "twelveMonthsBefore",
] as const;
const pointKeys = ["observedOn", "headcount"] as const;
const roundKeys = ["token", "on"] as const;
const eventKeys = ["event", "strength", "occurredOn"] as const;
const opennessKeys = ["score", "scoredOn"] as const;
const webKeys = ["outcome", "enabled", "readsJson"] as const;
const readKeys = [
  "resultId",
  "status",
  "score",
  "band",
  "factors",
  "summary",
  "signalsAsOf",
  "notAvailableReason",
] as const;
const factorKeys = ["factId", "direction", "note", "fact"] as const;

const beginRefusals = autonomousSourcingMoveReadBeginOutcomes.filter(
  (outcome) => outcome !== "admitted" && outcome !== "not_enough_data",
) as readonly Exclude<
  BeginAutonomousSourcingMoveReadPortResult["outcome"],
  "admitted" | "not_enough_data"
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

function readIsoDate(value: unknown): string {
  if (typeof value !== "string" || !isoDatePattern.test(value)) fail();
  return value;
}

function readNullableIsoDate(value: unknown): string | null {
  return value === null ? null : readIsoDate(value);
}

function readText(value: unknown, maximum: number): string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > maximum
  ) {
    fail();
  }
  return value;
}

function readNullableText(value: unknown, maximum: number): string | null {
  return value === null ? null : readText(value, maximum);
}

// ---------------------------------------------------------------------------
// The stage
// ---------------------------------------------------------------------------

function readPartialDate(
  value: unknown,
): Readonly<Record<string, unknown>> | null {
  if (value === null) return null;
  const record = readRecord(value, dateKeys);
  return Object.freeze({
    precision: readMember(record.precision, ["day", "month", "year"] as const),
    value: readText(record.value, 10),
  });
}

function readEmployment(
  value: unknown,
): readonly Readonly<Record<string, unknown>>[] {
  if (!Array.isArray(value) || value.length > maximumEmploymentEntries) fail();
  return Object.freeze(
    value.map((entry: unknown) => {
      const record = readRecord(entry, employmentKeys);
      return Object.freeze({
        companyId:
          record.companyId === null
            ? null
            : readInteger(record.companyId, 0, 999_999_999_999_999),
        endDate: readPartialDate(record.endDate),
        providerCompanyId: readNullableText(record.providerCompanyId, 64),
        startDate: readPartialDate(record.startDate),
        title: readNullableText(record.title, 300),
      });
    }),
  );
}

function readPending(entry: unknown): AutonomousSourcingMovePendingResult {
  const record = readRecord(entry, pendingKeys);
  const profile = readRecord(record.profile, profileKeys);
  return Object.freeze({
    personId: readUuid(record.personId),
    profile: Object.freeze({
      currentEmployment: readEmployment(profile.currentEmployment),
      pastEmployment: readEmployment(profile.pastEmployment),
      schemaVersion:
        profile.schemaVersion === null
          ? null
          : readInteger(profile.schemaVersion, 1, 999),
    }),
    resultId: readUuid(record.resultId),
  });
}

function readStage(
  row: Readonly<Record<string, unknown>>,
): LoadAutonomousSourcingMoveReadStagePortResult {
  const outcome = readMember(
    row.outcome,
    autonomousSourcingMoveReadStageOutcomes,
  );
  if (outcome === "loaded") {
    if (
      row.enabled !== true ||
      !Array.isArray(row.pendingJson) ||
      row.pendingJson.length > maximumPending
    ) {
      fail();
    }
    return Object.freeze({
      outcome,
      pending: Object.freeze(row.pendingJson.map(readPending)),
      promptVersionId: readUuid(row.promptVersionId),
      remaining: readInteger(row.remainingCount, 0, maximumRemaining),
    });
  }
  const expectedEnabled =
    outcome === "disabled"
      ? false
      : outcome === "prompt_unavailable"
        ? true
        : null;
  if (
    row.enabled !== expectedEnabled ||
    row.promptVersionId !== null ||
    row.pendingJson !== null ||
    row.remainingCount !== null
  ) {
    fail();
  }
  return Object.freeze({ outcome });
}

// ---------------------------------------------------------------------------
// Begin, settle, close
// ---------------------------------------------------------------------------

function readBegin(
  row: Readonly<Record<string, unknown>>,
): BeginAutonomousSourcingMoveReadPortResult {
  const outcome = readMember(
    row.outcome,
    autonomousSourcingMoveReadBeginOutcomes,
  );
  const rest = beginKeys.filter((key) => key !== "outcome");
  if (outcome === "admitted") {
    if (
      !isRecord(row.outputSchemaJson) ||
      !areAutonomousSourcingMoveFactsValid(row.factsJson)
    ) {
      fail();
    }
    return Object.freeze({
      aiRunId: readUuid(row.aiRunId),
      attemptNumber: readInteger(row.attemptNumber, 1, 2),
      facts: row.factsJson,
      jsonSchema: row.outputSchemaJson,
      model: readText(row.model, 200),
      moveReadId: readUuid(row.moveReadId),
      outcome,
      promptTemplate: readText(row.promptTemplate, 100_000),
      promptVersionId: readUuid(row.promptVersionId),
      reasoningEffort: readNullableMember(
        row.reasoningEffort,
        reasoningEfforts,
      ),
    });
  }
  if (outcome === "not_enough_data") {
    if (!areAutonomousSourcingMoveFactsValid(row.factsJson)) fail();
    for (const key of rest) {
      if (key !== "moveReadId" && key !== "factsJson" && row[key] !== null) {
        fail();
      }
    }
    return Object.freeze({ moveReadId: readUuid(row.moveReadId), outcome });
  }
  if (!(beginRefusals as readonly string[]).includes(outcome)) fail();
  for (const key of rest) if (row[key] !== null) fail();
  return Object.freeze({ outcome: outcome as (typeof beginRefusals)[number] });
}

function readSettle(
  row: Readonly<Record<string, unknown>>,
): SettleAutonomousSourcingMoveReadPortResult {
  const outcome = readMember(
    row.outcome,
    autonomousSourcingMoveReadSettleOutcomes,
  );
  if (outcome === "settled" || outcome === "replayed") {
    return Object.freeze({
      outcome,
      status: readMember(row.status, settledStatuses),
    });
  }
  if (row.status !== null) fail();
  return Object.freeze({ outcome });
}

function readClose(
  row: Readonly<Record<string, unknown>>,
): CloseAutonomousSourcingMoveReadStagePortResult {
  const outcome = readMember(
    row.outcome,
    autonomousSourcingMoveReadCloseOutcomes,
  );
  if (outcome === "closed" || outcome === "replayed") {
    return Object.freeze({
      outcome,
      skippedCount: readInteger(row.skippedCount, 0, maximumRemaining),
    });
  }
  if (row.skippedCount !== null) fail();
  return Object.freeze({ outcome });
}

/** The answer the settle door reads: exactly its keys, every value held to the table's own rules. */
function requireAnswer(
  answer: NonNullable<SettleAutonomousSourcingMoveReadCommand["answer"]>,
): Readonly<Record<string, unknown>> {
  if (answer.status === "invalid") {
    return {
      invalidReason: requireMember(
        answer.invalidReason,
        autonomousSourcingMoveReadInvalidReasons,
      ),
      status: "invalid",
    };
  }
  const score = requireCount(answer.score, 100);
  if (
    requireMember(answer.band, autonomousSourcingMoveBands) !==
    autonomousSourcingMoveBand(score)
  ) {
    throw new Error();
  }
  if (answer.factors.length < 1 || answer.factors.length > 5) throw new Error();
  const summary = answer.summary;
  if (
    typeof summary !== "string" ||
    summary.length < 1 ||
    summary.length > 200 ||
    /[\r\n]/u.test(summary)
  ) {
    throw new Error();
  }
  return {
    band: answer.band,
    factors: answer.factors.map((factor) => {
      if (
        typeof factor.note !== "string" ||
        factor.note.length < 1 ||
        factor.note.length > 160 ||
        /[\r\n]/u.test(factor.note) ||
        typeof factor.factId !== "string" ||
        factor.factId.length < 1 ||
        factor.factId.length > 3
      ) {
        throw new Error();
      }
      return {
        direction: requireMember(
          factor.direction,
          autonomousSourcingMoveDirections,
        ),
        factId: factor.factId,
        note: factor.note,
      };
    }),
    score,
    status: "scored",
    summary,
  };
}

function settleOperands(command: SettleAutonomousSourcingMoveReadCommand) {
  const kind = requireMember(
    command.kind,
    autonomousSourcingMoveReadSettleKinds,
  );
  if ((command.answer !== null) !== (kind === "answered")) throw new Error();
  const errorCode =
    command.errorCode === null
      ? null
      : requireMember(
          command.errorCode,
          kind === "reader_unavailable"
            ? unavailableCodes
            : providerFailureCodes,
        );
  if ((errorCode !== null) !== (kind !== "answered")) throw new Error();
  const cost = command.cost;
  const costStatus = requireMember(cost.status, [
    "calculated",
    "unpriced",
    "unknown",
  ] as const);
  return {
    aiRunId: requireUuid(command.aiRunId),
    answerJson:
      command.answer === null
        ? null
        : JSON.stringify(requireAnswer(command.answer)),
    claimToken: requireUuid(command.claimToken),
    costMicroUsd:
      cost.status === "calculated"
        ? requireCount(cost.costMicroUsd, maximumCostMicroUsd)
        : null,
    costStatus,
    errorCode,
    inputTokenCount: requireCount(command.inputTokenCount, maximumTokenCount),
    kind,
    moveReadId: requireUuid(command.moveReadId),
    outputTokenCount: requireCount(command.outputTokenCount, maximumTokenCount),
  };
}

function requireFacts(facts: readonly AutonomousSourcingMoveFact[]): string {
  if (!areAutonomousSourcingMoveFactsValid(facts)) throw new Error();
  return JSON.stringify(facts);
}

/**
 * The worker doors of the willingness read: read the stage, admit a call, settle it and close the
 * stage, and the Member's read. The claim token a step holds is passed in and not kept here.
 */
export function createAutonomousSourcingMoveReadRepository(
  execute: AutonomousSourcingMoveReadQueryExecutor,
  createError: () => Error,
): AutonomousSourcingMoveReadWorkerPort & AutonomousSourcingMoveReadQueryPort {
  const run = async <T>(operation: () => Promise<T>): Promise<T> => {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  };

  return Object.freeze({
    beginAutonomousSourcingMoveRead: (
      command: BeginAutonomousSourcingMoveReadCommand,
    ) =>
      run(async () => {
        const cycleId = requireUuid(command.cycleId);
        const claimToken = requireUuid(command.claimToken);
        const resultId = requireUuid(command.resultId);
        const factsJson = requireFacts(command.facts);
        const signalsAsOf = readIsoDate(command.signalsAsOf);
        const rows = await execute`
          select opened.outcome, opened.move_read_id as "moveReadId",
            opened.ai_run_id as "aiRunId", opened.attempt_number as "attemptNumber",
            opened.prompt_version_id as "promptVersionId", opened.model,
            opened.prompt_template as "promptTemplate",
            opened.output_schema_json as "outputSchemaJson",
            opened.reasoning_effort as "reasoningEffort", opened.facts_json as "factsJson"
          from private.begin_autonomous_sourcing_move_read(
            ${cycleId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
            ${resultId}::pg_catalog.uuid, ${factsJson}::pg_catalog.jsonb,
            ${signalsAsOf}::pg_catalog.date) as opened
        `;
        return readBegin(readSingleRow(rows, beginKeys));
      }),
    closeAutonomousSourcingMoveReadStage: (
      command: Readonly<{
        cycleId: string;
        claimToken: string;
        skipReason: string | null;
      }>,
    ) =>
      run(async () => {
        const cycleId = requireUuid(command.cycleId);
        const claimToken = requireUuid(command.claimToken);
        const skipReason =
          command.skipReason === null
            ? null
            : requireMember(
                command.skipReason,
                autonomousSourcingMoveReadSkipReasons,
              );
        const rows = await execute`
          select closed.outcome, closed.skipped_count as "skippedCount"
          from private.close_autonomous_sourcing_move_read_stage(
            ${cycleId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
            ${skipReason}::pg_catalog.text) as closed
        `;
        return readClose(readSingleRow(rows, closeKeys));
      }),
    loadAutonomousSourcingMoveReadStage: (
      command: Readonly<{ cycleId: string; claimToken: string; limit: number }>,
    ) =>
      run(async () => {
        const cycleId = requireUuid(command.cycleId);
        const claimToken = requireUuid(command.claimToken);
        const limit = readInteger(command.limit, 1, maximumPending);
        const rows = await execute`
          select loaded.outcome, loaded.enabled, loaded.prompt_version_id as "promptVersionId",
            loaded.pending_json as "pendingJson", loaded.remaining_count as "remainingCount"
          from private.load_autonomous_sourcing_move_read_stage(
            ${cycleId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
            ${limit}::pg_catalog.int4) as loaded
        `;
        return readStage(readSingleRow(rows, stageKeys));
      }),
    loadAutonomousSourcingMoveReads: (
      actor: AutonomousSourcingActor,
      roleId: string,
      resultIds: readonly string[],
    ) =>
      run(async (): Promise<LoadAutonomousSourcingMoveReadsPortResult> => {
        const memberId = requireUuid(actor.actorMemberId);
        const authUserId = requireUuid(actor.actorAuthUserId);
        const role = requireUuid(roleId);
        if (resultIds.length > maximumReads) throw new Error();
        const ids = resultIds.map(requireUuid);
        const rows = await execute`
          select door.outcome, door.enabled, door.reads_json as "readsJson"
          from private.load_autonomous_sourcing_move_reads(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${role}::pg_catalog.uuid, ${ids}::pg_catalog.uuid[]) as door
        `;
        return readWeb(readSingleRow(rows, webKeys), new Set(ids));
      }),
    settleAutonomousSourcingMoveRead: (
      command: SettleAutonomousSourcingMoveReadCommand,
    ) =>
      run(async () => {
        const operands = settleOperands(command);
        const rows = await execute`
          select settled.outcome, settled.status
          from private.settle_autonomous_sourcing_move_read(
            ${operands.moveReadId}::pg_catalog.uuid,
            ${operands.claimToken}::pg_catalog.uuid,
            ${operands.aiRunId}::pg_catalog.uuid,
            ${operands.kind}::pg_catalog.text,
            ${operands.answerJson}::pg_catalog.jsonb,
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

// ---------------------------------------------------------------------------
// The Member's read
// ---------------------------------------------------------------------------

/** One entry of the Member's read, checked against the ids asked about. */
export function readRead(
  entry: unknown,
  asked: ReadonlySet<string>,
): AutonomousSourcingMoveReadView {
  const record = readRecord(entry, readKeys);
  const resultId = readUuid(record.resultId);
  if (!asked.has(resultId)) fail();
  const status = readMember(record.status, webStatuses);
  const reason = readNullableMember(
    record.notAvailableReason,
    notAvailableReasons,
  );
  if (!Array.isArray(record.factors) || record.factors.length > 5) fail();
  const base = {
    resultId,
    signalsAsOf: readNullableIsoDate(record.signalsAsOf),
    status,
  };
  if (reason !== null) {
    if (
      record.score !== null ||
      record.band !== null ||
      record.summary !== null ||
      record.factors.length !== 0
    ) {
      fail();
    }
    return Object.freeze({
      ...base,
      band: null,
      factors: Object.freeze([]),
      notAvailableReason: reason,
      score: null,
      summary: null,
    });
  }
  if (status !== "scored") fail();
  const score = readInteger(record.score, 0, 100);
  const band = readMember(record.band, autonomousSourcingMoveBands);
  if (band !== autonomousSourcingMoveBand(score)) fail();
  if (record.factors.length < 1) fail();
  const cited = new Set<string>();
  const factors = record.factors.map((factorEntry: unknown) => {
    const factor = readRecord(factorEntry, factorKeys);
    const factId = readText(factor.factId, 3);
    if (
      cited.has(factId) ||
      !isAutonomousSourcingMoveFact(factor.fact) ||
      factor.fact.id !== factId
    ) {
      fail();
    }
    cited.add(factId);
    const note = readText(factor.note, 160);
    if (/[\r\n]/u.test(note)) fail();
    return Object.freeze({
      direction: readMember(factor.direction, autonomousSourcingMoveDirections),
      fact: factor.fact,
      factId,
      note,
    });
  });
  const summary = readText(record.summary, 200);
  if (/[\r\n]/u.test(summary)) fail();
  return Object.freeze({
    ...base,
    band,
    factors: Object.freeze(factors),
    notAvailableReason: null,
    score,
    summary,
  });
}

function readWeb(
  row: Readonly<Record<string, unknown>>,
  asked: ReadonlySet<string>,
): LoadAutonomousSourcingMoveReadsPortResult {
  const outcome = readMember(
    row.outcome,
    autonomousSourcingMoveReadWebOutcomes,
  );
  if (outcome !== "loaded") {
    if (row.enabled !== null || row.readsJson !== null) fail();
    return Object.freeze({ outcome });
  }
  if (
    typeof row.enabled !== "boolean" ||
    !Array.isArray(row.readsJson) ||
    row.readsJson.length > maximumReads ||
    (!row.enabled && row.readsJson.length > 0)
  ) {
    fail();
  }
  const reads = row.readsJson.map((entry: unknown) => readRead(entry, asked));
  if (new Set(reads.map((read) => read.resultId)).size !== reads.length) fail();
  return Object.freeze({
    enabled: row.enabled,
    outcome,
    reads: Object.freeze(reads),
  });
}

// ---------------------------------------------------------------------------
// The employer's market facts
// ---------------------------------------------------------------------------

function readPoint(
  value: unknown,
): AutonomousSourcingMoveHeadcountPoint | null {
  if (value === null) return null;
  const record = readRecord(value, pointKeys);
  return Object.freeze({
    headcount: readInteger(record.headcount, 0, 10_000_000),
    observedOn: readIsoDate(record.observedOn),
  });
}

function readCompany(value: unknown): AutonomousSourcingMoveSignals["company"] {
  const record = readRecord(value, companyKeys);
  let headcount: NonNullable<
    AutonomousSourcingMoveSignals["company"]
  >["headcount"] = null;
  if (record.headcount !== null) {
    const counts = readRecord(record.headcount, headcountKeys);
    const latest = readPoint(counts.latest);
    if (latest === null) fail();
    headcount = Object.freeze({
      latest,
      sixMonthsBefore: readPoint(counts.sixMonthsBefore),
      twelveMonthsBefore: readPoint(counts.twelveMonthsBefore),
    });
  }
  let lastRound: NonNullable<
    AutonomousSourcingMoveSignals["company"]
  >["lastRound"] = null;
  if (record.lastRound !== null) {
    const round = readRecord(record.lastRound, roundKeys);
    if (
      round.token !== null &&
      (typeof round.token !== "string" || !roundTokenPattern.test(round.token))
    ) {
      fail();
    }
    lastRound = Object.freeze({
      on: readIsoDate(round.on),
      token: round.token as string | null,
    });
  }
  if (!Array.isArray(record.events) || record.events.length > 5) fail();
  const events = record.events.map(
    (entry: unknown): AutonomousSourcingMoveCompanyEvent => {
      const event = readRecord(entry, eventKeys);
      return Object.freeze({
        event: readMember(event.event, autonomousSourcingMoveSignalKinds),
        occurredOn: readIsoDate(event.occurredOn),
        strength: readMember(event.strength, autonomousSourcingMoveStrengths),
      });
    },
  );
  let openness: NonNullable<
    AutonomousSourcingMoveSignals["company"]
  >["openness"] = null;
  if (record.openness !== null) {
    const score = readRecord(record.openness, opennessKeys);
    openness = Object.freeze({
      score: readInteger(score.score, 0, 10_000),
      scoredOn: readIsoDate(score.scoredOn),
    });
  }
  return Object.freeze({
    events: Object.freeze(events),
    headcount,
    lastRound,
    openness,
  });
}

/**
 * The default move signal source: the market tables, through one worker door that reads the employer
 * the person's profile names. An employer the profile gives no Exa id for, or the market does not
 * track, answers nothing, and the adapter never fills Talent Intelligence's part: a later adapter
 * composes with this one. A door that cannot answer (the round moved on, the result is not read here)
 * is a failure the step retries.
 */
export function createAutonomousSourcingMarketMoveSignalSource(
  execute: AutonomousSourcingMoveReadQueryExecutor,
  createError: () => Error,
): AutonomousSourcingMoveSignalSource {
  return Object.freeze({
    readAutonomousSourcingMoveSignals: async (
      request: AutonomousSourcingMoveSignalRequest,
    ): Promise<AutonomousSourcingMoveSignals> => {
      try {
        const asOf = readIsoDate(request.asOf);
        if (request.employerExaCompanyId === null) {
          return Object.freeze({ asOf, company: null, talent: null });
        }
        const cycleId = requireUuid(request.cycleId);
        const resultId = requireUuid(request.resultId);
        const exaId = readText(request.employerExaCompanyId, 64);
        const rows = await execute`
          select door.outcome, pg_catalog.to_char(door.as_of, 'YYYY-MM-DD') as "asOf",
            door.company_json as "companyJson"
          from private.read_autonomous_sourcing_move_signals(
            ${cycleId}::pg_catalog.uuid, ${resultId}::pg_catalog.uuid,
            ${exaId}::pg_catalog.text) as door
        `;
        const row = readSingleRow(rows, signalKeys);
        const outcome = readMember(
          row.outcome,
          autonomousSourcingMoveReadSignalOutcomes,
        );
        if (outcome === "untracked") {
          if (row.companyJson !== null) fail();
          return Object.freeze({
            asOf: readIsoDate(row.asOf),
            company: null,
            talent: null,
          });
        }
        if (outcome !== "read") throw new Error();
        return Object.freeze({
          asOf: readIsoDate(row.asOf),
          company: readCompany(row.companyJson),
          talent: null,
        });
      } catch {
        throw createError();
      }
    },
  });
}
