import type {
  AutonomousSourcingActor,
  AutonomousSourcingLearningDecision,
  AutonomousSourcingLearningExample,
  AutonomousSourcingLearningLine,
  AutonomousSourcingLearningsPort,
  AutonomousSourcingLearningsView,
  EditAutonomousSourcingLearningsCommand,
  EditAutonomousSourcingLearningsPortOutcome,
  EditAutonomousSourcingLearningsPortResult,
  LoadAutonomousSourcingLearningsPortResult,
} from "@provena/application";
import {
  autonomousSourcingLearningExampleKinds,
  autonomousSourcingLearningExamplesCeiling,
  autonomousSourcingLearningLineMaxLength,
  autonomousSourcingLearningLinesCeiling,
  autonomousSourcingLearningOriginKinds,
  autonomousSourcingLearningSources,
  autonomousSourcingReviewDecisions,
  autonomousSourcingReviewNoteMaxLength,
  autonomousSourcingReviewReasonCodes,
  autonomousSourcingVerdicts,
} from "@provena/domain";

import {
  normalizeUuidInput,
  readBoolean,
  readInteger,
  readMember,
  readNonEmptyString,
  readNullableMember,
  readNullableString,
  readNullableTimestampText,
  readNullableUuid,
  readRecord,
  readSingleRow,
  readTimestampText,
  readUuid,
  type TriageErrorFactory,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

export type AutonomousSourcingLearningsQueryExecutor = TriageQueryExecutor;

/*
 * Every result is read with exact keys and closed vocabularies, so a database
 * revision this adapter was not written for is refused instead of half-read.
 * Identifiers are normalized before any query, and nothing here logs or echoes a
 * row, because a learning and a decision's note are free text a Member typed.
 * This package does not import `@provena/contracts` (the dependency-cruiser
 * package boundary), so the shape is checked here rather than with a schema.
 */

function fail(): never {
  throw new Error("Invalid autonomous sourcing learnings database result.");
}

/** A line cites at most this many decisions on the screen. */
const maximumCitations = 200;
const maximumStableKeyLength = 100;
const maximumCount = 1_000_000;

const rowKeys = ["outcome", "learningsJson"] as const;
const viewKeys = [
  "versionId",
  "versionNumber",
  "lockVersion",
  "source",
  "createdAt",
  "createdByName",
  "limits",
  "lines",
  "examples",
] as const;
const limitKeys = ["lines", "examples", "lineMaxLength"] as const;
const lineKeys = [
  "lineId",
  "stableKey",
  "ordinal",
  "text",
  "originKind",
  "editedFromLineId",
  "createdByName",
  "decisions",
] as const;
const decisionKeys = [
  "decisionId",
  "decision",
  "quickPicks",
  "note",
  "decidedAt",
  "judgeVerdict",
  "superseded",
] as const;
const exampleKeys = ["decisionId", "kind", "ordinal"] as const;

function characterCount(text: string): number {
  return [...text].length;
}

function readDecision(value: unknown): AutonomousSourcingLearningDecision {
  const record = readRecord(value, decisionKeys);
  const decision = readMember(
    record.decision,
    autonomousSourcingReviewDecisions,
  );
  if (!Array.isArray(record.quickPicks)) fail();
  const quickPicks = record.quickPicks.map((pick) =>
    readMember(pick, autonomousSourcingReviewReasonCodes),
  );
  if (new Set(quickPicks).size !== quickPicks.length) fail();
  const note = readNullableString(record.note);
  if (
    note !== null &&
    (note === "" ||
      characterCount(note) > autonomousSourcingReviewNoteMaxLength)
  ) {
    fail();
  }
  // A rejection needs a quick pick or a note, and an approval can carry neither.
  if (decision === "rejected" && quickPicks.length === 0 && note === null) {
    fail();
  }
  return Object.freeze({
    decidedAt: new Date(readTimestampText(record.decidedAt)),
    decision,
    decisionId: readUuid(record.decisionId),
    judgeVerdict: readNullableMember(
      record.judgeVerdict,
      autonomousSourcingVerdicts,
    ),
    note,
    quickPicks: Object.freeze(quickPicks),
    superseded: readBoolean(record.superseded),
  });
}

function readLine(
  value: unknown,
  position: number,
): AutonomousSourcingLearningLine {
  const record = readRecord(value, lineKeys);
  const ordinal = readInteger(
    record.ordinal,
    0,
    autonomousSourcingLearningLinesCeiling - 1,
  );
  // The list is numbered from the first, with no gap.
  if (ordinal !== position) fail();
  const stableKey = readNonEmptyString(record.stableKey);
  if (characterCount(stableKey) > maximumStableKeyLength) fail();
  const text = readNonEmptyString(record.text);
  if (
    text.trim() !== text ||
    characterCount(text) > autonomousSourcingLearningLineMaxLength
  ) {
    fail();
  }
  const originKind = readMember(
    record.originKind,
    autonomousSourcingLearningOriginKinds,
  );
  const createdByName = readNullableString(record.createdByName);
  // Only an agent line has no author, and a Member's line names one.
  if ((createdByName === null) !== (originKind === "agent")) fail();
  if (createdByName === "") fail();
  if (!Array.isArray(record.decisions)) fail();
  if (record.decisions.length > maximumCitations) fail();
  const decisions = record.decisions.map(readDecision);
  if (
    new Set(decisions.map((decision) => decision.decisionId)).size !==
    decisions.length
  ) {
    fail();
  }
  return Object.freeze({
    createdByName,
    decisions: Object.freeze(decisions),
    editedFromLineId: readNullableUuid(record.editedFromLineId),
    lineId: readUuid(record.lineId),
    ordinal,
    originKind,
    stableKey,
    text,
  });
}

function readExample(
  value: unknown,
  position: number,
): AutonomousSourcingLearningExample {
  const record = readRecord(value, exampleKeys);
  const ordinal = readInteger(
    record.ordinal,
    0,
    autonomousSourcingLearningExamplesCeiling - 1,
  );
  if (ordinal !== position) fail();
  return Object.freeze({
    decisionId: readUuid(record.decisionId),
    kind: readMember(record.kind, autonomousSourcingLearningExampleKinds),
    ordinal,
  });
}

function readView(value: unknown): AutonomousSourcingLearningsView {
  const record = readRecord(value, viewKeys);
  const versionId = readNullableUuid(record.versionId);
  const source = readNullableMember(
    record.source,
    autonomousSourcingLearningSources,
  );
  const createdAt = readNullableTimestampText(record.createdAt);
  const createdByName = readNullableString(record.createdByName);
  if (createdByName === "") fail();
  const lockVersion = readInteger(record.lockVersion, 0);
  const limitRecord = readRecord(record.limits, limitKeys);
  const limits = Object.freeze({
    examples: readInteger(
      limitRecord.examples,
      0,
      autonomousSourcingLearningExamplesCeiling,
    ),
    lineMaxLength: readInteger(
      limitRecord.lineMaxLength,
      autonomousSourcingLearningLineMaxLength,
      autonomousSourcingLearningLineMaxLength,
    ),
    lines: readInteger(
      limitRecord.lines,
      1,
      autonomousSourcingLearningLinesCeiling,
    ),
  });
  if (!Array.isArray(record.lines) || !Array.isArray(record.examples)) fail();
  if (
    record.lines.length > autonomousSourcingLearningLinesCeiling ||
    record.examples.length > autonomousSourcingLearningExamplesCeiling
  ) {
    fail();
  }
  const lines = record.lines.map(readLine);
  const examples = record.examples.map(readExample);
  if (
    new Set(lines.map((line) => line.lineId)).size !== lines.length ||
    new Set(lines.map((line) => line.stableKey)).size !== lines.length ||
    new Set(examples.map((example) => example.decisionId)).size !==
      examples.length
  ) {
    fail();
  }
  if (versionId === null) {
    // A Role with no learnings has nothing: no version, no author, no lines.
    const versionNumber = record.versionNumber;
    if (
      versionNumber !== null ||
      source !== null ||
      createdAt !== null ||
      createdByName !== null ||
      lockVersion !== 0 ||
      lines.length > 0 ||
      examples.length > 0
    ) {
      fail();
    }
    return Object.freeze({
      createdAt: null,
      createdByName: null,
      examples: Object.freeze(examples),
      limits,
      lines: Object.freeze(lines),
      lockVersion: BigInt(0),
      source: null,
      versionId: null,
      versionNumber: null,
    });
  }
  if (source === null || createdAt === null || lockVersion < 1) fail();
  // An agent version has no author and a Member's version names one.
  if ((createdByName === null) !== (source === "agent")) fail();
  return Object.freeze({
    createdAt: new Date(createdAt),
    createdByName,
    examples: Object.freeze(examples),
    limits,
    lines: Object.freeze(lines),
    lockVersion: BigInt(lockVersion),
    source,
    versionId,
    versionNumber: readInteger(record.versionNumber, 1),
  });
}

const editKeys = [
  "outcome",
  "versionId",
  "versionNumber",
  "lockVersion",
  "lineLimit",
  "wasReplayed",
] as const;
const editOutcomes = [
  "edited",
  "replayed",
  "unchanged",
  "stale",
  "too_many_lines",
  "actor_forbidden",
  "invalid_request",
  "role_not_found",
  "idempotency_conflict",
] as const satisfies readonly EditAutonomousSourcingLearningsPortOutcome[];

function readEditRow(
  value: unknown,
): EditAutonomousSourcingLearningsPortResult {
  const row = readSingleRow(value, editKeys);
  const outcome = readMember(row.outcome, editOutcomes);
  const wasReplayed = readBoolean(row.wasReplayed);
  if (wasReplayed !== (outcome === "replayed")) fail();
  const lineLimit =
    row.lineLimit === null
      ? null
      : readInteger(row.lineLimit, 1, autonomousSourcingLearningLinesCeiling);
  const versionId = readNullableUuid(row.versionId);
  const versionNumber =
    row.versionNumber === null
      ? null
      : readInteger(row.versionNumber, 1, maximumCount);
  const lockVersion =
    row.lockVersion === null ? null : readInteger(row.lockVersion, 0);

  if (outcome === "actor_forbidden") {
    // Decided before anything was read.
    if (
      versionId !== null ||
      versionNumber !== null ||
      lockVersion !== null ||
      lineLimit !== null
    ) {
      fail();
    }
  } else if (outcome === "too_many_lines") {
    if (
      lineLimit === null ||
      versionId !== null ||
      versionNumber !== null ||
      lockVersion !== null
    ) {
      fail();
    }
  } else if (
    outcome === "invalid_request" ||
    outcome === "role_not_found" ||
    outcome === "idempotency_conflict"
  ) {
    // Refused before any version was read. Only an early invalid request can
    // come before the policy was.
    if (
      versionId !== null ||
      versionNumber !== null ||
      lockVersion !== null ||
      (outcome !== "invalid_request" && lineLimit === null)
    ) {
      fail();
    }
  } else {
    // edited, replayed, unchanged and stale all name what is in force.
    if (lineLimit === null || lockVersion === null) fail();
    if ((versionId === null) !== (versionNumber === null)) fail();
    // A Role with no version is at lock version 0, and only an empty list or a
    // stale first save is answered for one.
    if ((versionId === null) !== (lockVersion === 0)) fail();
    if (versionId === null && outcome !== "unchanged" && outcome !== "stale") {
      fail();
    }
  }
  return Object.freeze({
    lineLimit,
    lockVersion: lockVersion === null ? null : BigInt(lockVersion),
    outcome,
    versionId,
    versionNumber,
    wasReplayed,
  });
}

/** The list a Member saves, checked before any query. */
function readEditLines(
  lines: EditAutonomousSourcingLearningsCommand["lines"],
): readonly { sourceLineId: string | null; text: string }[] {
  if (
    !Array.isArray(lines) ||
    lines.length > autonomousSourcingLearningLinesCeiling
  ) {
    throw new Error();
  }
  return lines.map((line) => {
    const keys = Object.keys(line as object).sort();
    if (
      keys.length !== 2 ||
      keys[0] !== "sourceLineId" ||
      keys[1] !== "text" ||
      typeof line.text !== "string"
    ) {
      throw new Error();
    }
    if (line.sourceLineId === null) {
      return { sourceLineId: null, text: line.text };
    }
    const sourceLineId = normalizeUuidInput(line.sourceLineId);
    if (sourceLineId === null) throw new Error();
    return { sourceLineId, text: line.text };
  });
}

/** The web doors: read a Role's learnings and save the whole list again. */
export function createAutonomousSourcingLearningsRepository(
  execute: AutonomousSourcingLearningsQueryExecutor,
  createError: TriageErrorFactory,
): AutonomousSourcingLearningsPort {
  return Object.freeze({
    async loadAutonomousSourcingLearnings(
      actor: AutonomousSourcingActor,
      roleId: string,
    ): Promise<LoadAutonomousSourcingLearningsPortResult> {
      try {
        const memberId = normalizeUuidInput(actor.actorMemberId);
        const authUserId = normalizeUuidInput(actor.actorAuthUserId);
        const role = normalizeUuidInput(roleId);
        if (memberId === null || authUserId === null || role === null) {
          throw new Error();
        }
        const rows = await execute`
          select loaded.outcome, loaded.learnings_json as "learningsJson"
          from private.load_autonomous_sourcing_learnings_v2(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${role}::pg_catalog.uuid) as loaded
        `;
        const row = readSingleRow(rows, rowKeys);
        if (
          row.outcome === "actor_forbidden" ||
          row.outcome === "role_not_found"
        ) {
          if (row.learningsJson !== null) throw new Error();
          return Object.freeze({ outcome: row.outcome });
        }
        if (row.outcome !== "loaded") throw new Error();
        return Object.freeze({
          outcome: "loaded" as const,
          view: readView(row.learningsJson),
        });
      } catch {
        throw createError();
      }
    },
    async editAutonomousSourcingLearnings(
      command: EditAutonomousSourcingLearningsCommand,
    ): Promise<EditAutonomousSourcingLearningsPortResult> {
      try {
        const memberId = normalizeUuidInput(command.actorMemberId);
        const authUserId = normalizeUuidInput(command.actorAuthUserId);
        const roleId = normalizeUuidInput(command.roleId);
        const idempotencyKey = normalizeUuidInput(command.idempotencyKey);
        const correlationId = normalizeUuidInput(command.correlationId);
        const expectedVersionId =
          command.expectedVersionId === null
            ? null
            : normalizeUuidInput(command.expectedVersionId);
        if (
          memberId === null ||
          authUserId === null ||
          roleId === null ||
          idempotencyKey === null ||
          correlationId === null ||
          (command.expectedVersionId !== null && expectedVersionId === null) ||
          typeof command.expectedLockVersion !== "bigint" ||
          command.expectedLockVersion < BigInt(0)
        ) {
          throw new Error();
        }
        const lines = readEditLines(command.lines);
        const rows = await execute`
          select edited.outcome, edited.version_id as "versionId",
            edited.version_number as "versionNumber",
            edited.lock_version as "lockVersion",
            edited.line_limit as "lineLimit",
            edited.was_replayed as "wasReplayed"
          from private.edit_autonomous_sourcing_learnings(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid,
            ${expectedVersionId}::pg_catalog.uuid,
            ${command.expectedLockVersion}::pg_catalog.int8,
            ${JSON.stringify(lines)}::pg_catalog.jsonb,
            ${idempotencyKey}::pg_catalog.uuid,
            ${correlationId}::pg_catalog.uuid) as edited
        `;
        return readEditRow(rows);
      } catch {
        throw createError();
      }
    },
  });
}
