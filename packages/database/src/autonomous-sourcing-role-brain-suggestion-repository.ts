import type {
  AutonomousSourcingActor,
  AutonomousSourcingRoleBrainSuggestion,
  AutonomousSourcingRoleBrainSuggestionDecision,
  AutonomousSourcingRoleBrainSuggestionsPort,
  AutonomousSourcingRoleBrainSuggestionsView,
  AutonomousSourcingRoleBrainSuggestionsWorkerPort,
  LoadAutonomousSourcingRoleBrainSuggestionsPortResult,
  RaisedAutonomousSourcingRoleBrainSuggestionsForRole,
  ResolveAutonomousSourcingRoleBrainSuggestionCommand,
  ResolveAutonomousSourcingRoleBrainSuggestionOutcome,
  ResolveAutonomousSourcingRoleBrainSuggestionResult,
} from "@provena/application";
import {
  autonomousSourcingReviewDecisions,
  autonomousSourcingReviewNoteMaxLength,
  autonomousSourcingReviewReasonCodes,
  autonomousSourcingRoleBrainSuggestionKinds,
  autonomousSourcingRoleBrainSuggestionRanges,
  autonomousSourcingRoleBrainSuggestionRejectPicks,
  autonomousSourcingRoleBrainSuggestionResolutions,
  autonomousSourcingRoleBrainSuggestionStatuses,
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
  readRows,
  readSingleRow,
  readTimestampText,
  readUuid,
  type TriageErrorFactory,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

export type AutonomousSourcingRoleBrainSuggestionQueryExecutor =
  TriageQueryExecutor;

/*
 * Every result is read with exact keys and closed vocabularies, so a database
 * revision this adapter was not written for is refused instead of half-read.
 * Identifiers are normalized before any query, and nothing here logs or echoes a
 * row, because a cited decision's note is free text a Member typed. This package
 * does not import `@provena/contracts` (the dependency-cruiser package boundary),
 * so the shape is checked here rather than with a schema.
 */

function fail(): never {
  throw new Error("Invalid autonomous sourcing Role Brain suggestions result.");
}

const maximumCount = 1_000_000;
/** The door lists at most this many cited decisions of a suggestion. */
const maximumCitedDecisions = 20;
/** And at most this many closed suggestions. */
const maximumRecent = 10;
const maximumSubjectLength = 200;
const maximumNameLength = 500;

const rowKeys = ["outcome", "suggestionsJson"] as const;
const viewKeys = ["roleBrain", "threshold", "open", "recent"] as const;
const roleBrainKeys = [
  "approvedVersionId",
  "approvedVersionNumber",
  "editPending",
] as const;
const suggestionKeys = [
  "suggestionId",
  "kind",
  "status",
  "lockVersion",
  "outOfDate",
  "roleBrainVersionNumber",
  "mustHave",
  "quickPick",
  "evidenceCount",
  "currentEvidenceCount",
  "raisedAt",
  "resolvedAt",
  "resolvedByName",
  "decisions",
] as const;
const mustHaveKeys = ["stableKey", "text"] as const;
const decisionKeys = [
  "decisionId",
  "decision",
  "quickPicks",
  "note",
  "decidedAt",
  "judgeVerdict",
  "rejectSample",
  "superseded",
] as const;

function characterCount(text: string): number {
  return [...text].length;
}

function readDecision(
  value: unknown,
): AutonomousSourcingRoleBrainSuggestionDecision {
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
    rejectSample: readBoolean(record.rejectSample),
    superseded: readBoolean(record.superseded),
  });
}

function readSuggestion(value: unknown): AutonomousSourcingRoleBrainSuggestion {
  const record = readRecord(value, suggestionKeys);
  const kind = readMember(
    record.kind,
    autonomousSourcingRoleBrainSuggestionKinds,
  );
  const status = readMember(
    record.status,
    autonomousSourcingRoleBrainSuggestionStatuses,
  );
  const outOfDate = readBoolean(record.outOfDate);
  // Closed by the sweep or found stale, or open and left behind; never a closed one a
  // Member decided.
  if (status === "out_of_date" ? !outOfDate : status !== "open" && outOfDate) {
    fail();
  }

  let mustHave: AutonomousSourcingRoleBrainSuggestion["mustHave"] = null;
  if (record.mustHave !== null) {
    const entry = readRecord(record.mustHave, mustHaveKeys);
    const stableKey = readNonEmptyString(entry.stableKey);
    const text = readNonEmptyString(entry.text);
    if (
      characterCount(stableKey) > maximumSubjectLength ||
      characterCount(text) > 5_000
    ) {
      fail();
    }
    mustHave = Object.freeze({ stableKey, text });
  }
  const quickPick = readNullableMember(
    record.quickPick,
    autonomousSourcingRoleBrainSuggestionRejectPicks,
  );
  // One kind names a must-have and the other a quick pick, and neither names both.
  if (
    kind === "approved_missing_must_have"
      ? mustHave === null || quickPick !== null
      : mustHave !== null || quickPick === null
  ) {
    fail();
  }

  const evidenceCount = readInteger(record.evidenceCount, 0, maximumCount);
  const currentEvidenceCount = readInteger(
    record.currentEvidenceCount,
    0,
    evidenceCount,
  );
  if (!Array.isArray(record.decisions)) fail();
  if (
    record.decisions.length > maximumCitedDecisions ||
    record.decisions.length > evidenceCount
  ) {
    fail();
  }
  const decisions = record.decisions.map(readDecision);
  if (
    new Set(decisions.map((decision) => decision.decisionId)).size !==
    decisions.length
  ) {
    fail();
  }

  const resolvedAt = readNullableTimestampText(record.resolvedAt);
  const resolvedByName = readNullableString(record.resolvedByName);
  if (
    resolvedByName === "" ||
    (resolvedByName !== null &&
      characterCount(resolvedByName) > maximumNameLength)
  ) {
    fail();
  }
  // Open has no closing time, and only a Member who closed it is named.
  if ((resolvedAt === null) !== (status === "open")) fail();
  if (
    (resolvedByName !== null) !==
    (status === "dismissed" || status === "done")
  ) {
    fail();
  }

  return Object.freeze({
    currentEvidenceCount,
    decisions: Object.freeze(decisions),
    evidenceCount,
    kind,
    lockVersion: BigInt(readInteger(record.lockVersion, 0)),
    mustHave,
    outOfDate,
    quickPick,
    raisedAt: new Date(readTimestampText(record.raisedAt)),
    resolvedAt: resolvedAt === null ? null : new Date(resolvedAt),
    resolvedByName,
    roleBrainVersionNumber: readInteger(record.roleBrainVersionNumber, 1),
    status,
    suggestionId: readUuid(record.suggestionId),
  });
}

function readView(value: unknown): AutonomousSourcingRoleBrainSuggestionsView {
  const record = readRecord(value, viewKeys);
  const roleBrainRecord = readRecord(record.roleBrain, roleBrainKeys);
  const approvedVersionId = readNullableUuid(roleBrainRecord.approvedVersionId);
  const approvedVersionNumber =
    roleBrainRecord.approvedVersionNumber === null
      ? null
      : readInteger(roleBrainRecord.approvedVersionNumber, 1);
  // A version is named by its id and its number together, or by neither.
  if ((approvedVersionId === null) !== (approvedVersionNumber === null)) fail();
  const editPending = readBoolean(roleBrainRecord.editPending);
  const [lowest, highest] =
    autonomousSourcingRoleBrainSuggestionRanges.minDisagreements;
  const threshold = readInteger(record.threshold, lowest, highest);
  if (!Array.isArray(record.open) || !Array.isArray(record.recent)) fail();
  if (record.recent.length > maximumRecent) fail();
  const open = record.open.map(readSuggestion);
  const recent = record.recent.map(readSuggestion);
  if (open.some((suggestion) => suggestion.status !== "open")) fail();
  if (recent.some((suggestion) => suggestion.status === "open")) fail();
  const ids = [...open, ...recent].map((suggestion) => suggestion.suggestionId);
  if (new Set(ids).size !== ids.length) fail();
  return Object.freeze({
    open: Object.freeze(open),
    recent: Object.freeze(recent),
    roleBrain: Object.freeze({
      approvedVersionId,
      approvedVersionNumber,
      editPending,
    }),
    threshold,
  });
}

const resolveKeys = [
  "outcome",
  "status",
  "lockVersion",
  "wasReplayed",
] as const;
const resolveOutcomes = [
  "resolved",
  "replayed",
  "already_resolved",
  "stale",
  "out_of_date",
  "not_found",
  "role_not_found",
  "idempotency_conflict",
  "actor_forbidden",
  "invalid_request",
] as const satisfies readonly ResolveAutonomousSourcingRoleBrainSuggestionOutcome[];

function readResolveRow(
  value: unknown,
  command: Readonly<{ resolution: string }>,
): ResolveAutonomousSourcingRoleBrainSuggestionResult {
  const row = readSingleRow(value, resolveKeys);
  const outcome = readMember(row.outcome, resolveOutcomes);
  const wasReplayed = readBoolean(row.wasReplayed);
  if (wasReplayed !== (outcome === "replayed")) fail();
  const status = readNullableMember(
    row.status,
    autonomousSourcingRoleBrainSuggestionStatuses,
  );
  const lockVersion =
    row.lockVersion === null ? null : readInteger(row.lockVersion, 0);

  switch (outcome) {
    case "resolved":
    case "replayed":
      // A close, or the report of one, names the resolution it made, and a replay is
      // of a request with the same resolution.
      if (status !== command.resolution) fail();
      if (lockVersion === null || lockVersion < 1) fail();
      break;
    case "already_resolved":
      if (status === null || status === "open") fail();
      if (lockVersion === null || lockVersion < 1) fail();
      break;
    case "stale":
      if (status !== "open" || lockVersion === null) fail();
      break;
    case "out_of_date":
      if (status !== "out_of_date") fail();
      if (lockVersion === null || lockVersion < 1) fail();
      break;
    case "not_found":
    case "role_not_found":
    case "idempotency_conflict":
    case "actor_forbidden":
    case "invalid_request":
      // Refused before any suggestion was read.
      if (status !== null || lockVersion !== null) fail();
      break;
  }
  return Object.freeze({
    lockVersion: lockVersion === null ? null : BigInt(lockVersion),
    outcome,
    status,
    wasReplayed,
  });
}

/** The web doors: read a Role's suggestions and close one. */
export function createAutonomousSourcingRoleBrainSuggestionsRepository(
  execute: AutonomousSourcingRoleBrainSuggestionQueryExecutor,
  createError: TriageErrorFactory,
): AutonomousSourcingRoleBrainSuggestionsPort {
  return Object.freeze({
    async loadAutonomousSourcingRoleBrainSuggestions(
      actor: AutonomousSourcingActor,
      roleId: string,
    ): Promise<LoadAutonomousSourcingRoleBrainSuggestionsPortResult> {
      try {
        const memberId = normalizeUuidInput(actor.actorMemberId);
        const authUserId = normalizeUuidInput(actor.actorAuthUserId);
        const role = normalizeUuidInput(roleId);
        if (memberId === null || authUserId === null || role === null) {
          throw new Error();
        }
        const rows = await execute`
          select loaded.outcome, loaded.suggestions_json as "suggestionsJson"
          from private.load_autonomous_sourcing_role_brain_suggestions_v2(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${role}::pg_catalog.uuid) as loaded
        `;
        const row = readSingleRow(rows, rowKeys);
        if (
          row.outcome === "actor_forbidden" ||
          row.outcome === "role_not_found"
        ) {
          if (row.suggestionsJson !== null) throw new Error();
          return Object.freeze({ outcome: row.outcome });
        }
        if (row.outcome !== "loaded") throw new Error();
        return Object.freeze({
          outcome: "loaded" as const,
          view: readView(row.suggestionsJson),
        });
      } catch {
        throw createError();
      }
    },
    async resolveAutonomousSourcingRoleBrainSuggestion(
      command: ResolveAutonomousSourcingRoleBrainSuggestionCommand,
    ): Promise<ResolveAutonomousSourcingRoleBrainSuggestionResult> {
      try {
        const memberId = normalizeUuidInput(command.actorMemberId);
        const authUserId = normalizeUuidInput(command.actorAuthUserId);
        const roleId = normalizeUuidInput(command.roleId);
        const suggestionId = normalizeUuidInput(command.suggestionId);
        const idempotencyKey = normalizeUuidInput(command.idempotencyKey);
        const correlationId = normalizeUuidInput(command.correlationId);
        if (
          memberId === null ||
          authUserId === null ||
          roleId === null ||
          suggestionId === null ||
          idempotencyKey === null ||
          correlationId === null ||
          !(
            autonomousSourcingRoleBrainSuggestionResolutions as readonly string[]
          ).includes(command.resolution) ||
          typeof command.expectedLockVersion !== "bigint" ||
          command.expectedLockVersion < BigInt(0)
        ) {
          throw new Error();
        }
        const rows = await execute`
          select resolved.outcome, resolved.status,
            resolved.lock_version as "lockVersion",
            resolved.was_replayed as "wasReplayed"
          from private.resolve_autonomous_sourcing_role_brain_suggestion(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid, ${suggestionId}::pg_catalog.uuid,
            ${command.resolution}::pg_catalog.text,
            ${command.expectedLockVersion}::pg_catalog.int8,
            ${idempotencyKey}::pg_catalog.uuid,
            ${correlationId}::pg_catalog.uuid) as resolved
        `;
        return readResolveRow(rows, command);
      } catch {
        throw createError();
      }
    },
  });
}

const raiseKeys = [
  "roleId",
  "raisedCount",
  "evidenceAddedCount",
  "outOfDateCount",
] as const;

/** The worker door: the cron's sweep. */
export function createAutonomousSourcingRoleBrainSuggestionsWorkerRepository(
  execute: AutonomousSourcingRoleBrainSuggestionQueryExecutor,
  createError: TriageErrorFactory,
): AutonomousSourcingRoleBrainSuggestionsWorkerPort {
  return Object.freeze({
    async raiseAutonomousSourcingRoleBrainSuggestions(
      command: Readonly<{ batchSize: number; correlationId: string }>,
    ): Promise<readonly RaisedAutonomousSourcingRoleBrainSuggestionsForRole[]> {
      try {
        const correlationId = normalizeUuidInput(command.correlationId);
        if (
          correlationId === null ||
          !Number.isSafeInteger(command.batchSize) ||
          command.batchSize < 1 ||
          command.batchSize > 100
        ) {
          throw new Error();
        }
        const rows = readRows(
          await execute`
            select raised.role_id as "roleId",
              raised.raised_count as "raisedCount",
              raised.evidence_added_count as "evidenceAddedCount",
              raised.out_of_date_count as "outOfDateCount"
            from private.raise_autonomous_sourcing_role_brain_suggestions(
              ${command.batchSize}::pg_catalog.int4,
              ${correlationId}::pg_catalog.uuid) as raised
          `,
          raiseKeys,
        );
        if (rows.length > command.batchSize) throw new Error();
        const roles = rows.map(
          (row): RaisedAutonomousSourcingRoleBrainSuggestionsForRole =>
            Object.freeze({
              evidenceAddedCount: readInteger(
                row.evidenceAddedCount,
                0,
                maximumCount,
              ),
              outOfDateCount: readInteger(row.outOfDateCount, 0, maximumCount),
              raisedCount: readInteger(row.raisedCount, 0, maximumCount),
              roleId: readUuid(row.roleId),
            }),
        );
        // The door answers each Role once, in id order.
        if (
          roles.some(
            (role, index) =>
              index > 0 && role.roleId <= roles[index - 1]!.roleId,
          )
        ) {
          throw new Error();
        }
        return Object.freeze(roles);
      } catch {
        throw createError();
      }
    },
  });
}
