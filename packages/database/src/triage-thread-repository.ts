import type {
  AnnotateReplyLabelEventCommand,
  AnnotateReplyLabelEventPortResult,
  OpenTriageThreadCommand,
  OpenTriageThreadPortResult,
  RelabelTriageThreadCommand,
  RelabelTriageThreadPortResult,
  TagTriageThreadCommand,
  TagTriageThreadPortResult,
  TriageActor,
  TriageConflictResult,
  TriageThreadCommandStorePort,
} from "@provena/application";
import {
  isReplyLabel,
  triageEdgeTags,
  triageThreadStates,
} from "@provena/domain";

import {
  fail,
  normalizeUuidInput,
  readBoolean,
  readInteger,
  readMember,
  readNull,
  readNullableInteger,
  readNullableString,
  readSingleRow,
  readUuid,
  type TriageErrorFactory,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

export type TriageThreadQueryExecutor = TriageQueryExecutor;

/** `triage_lock_version` is a non-negative `bigint`. */
function isLockVersion(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function readActor(actor: TriageActor) {
  const actorMemberId = normalizeUuidInput(actor.actorMemberId);
  const actorAuthUserId = normalizeUuidInput(actor.actorAuthUserId);
  return actorMemberId === null || actorAuthUserId === null
    ? null
    : { actorAuthUserId, actorMemberId };
}

function readConflict(
  row: Readonly<Record<string, unknown>>,
): TriageConflictResult {
  if (row.wasReplayed !== false) fail();
  return Object.freeze({
    lastActorDisplayName: readNullableString(row.lastActorDisplayName),
    outcome: "triage_conflict",
    triageLockVersion: readInteger(row.triageLockVersion, 0),
  });
}

/**
 * A refusal writes nothing, so it carries no identifier, actor name or replay
 * flag. Refusals decided after the thread was read echo its version, which the
 * port does not expose because only a conflict is resolved against it.
 */
function assertBareRefusal(
  row: Readonly<Record<string, unknown>>,
  idKey: string,
): void {
  readNullableInteger(row.triageLockVersion, 0);
  if (
    row[idKey] !== null ||
    row.lastActorDisplayName !== null ||
    row.wasReplayed !== false
  ) {
    fail();
  }
}

const openKeys = ["outcome", "triageState"] as const;

function mapOpen(value: unknown): OpenTriageThreadPortResult {
  const row = readSingleRow(value, openKeys);
  if (row.outcome === "opened") {
    if (row.triageState !== "open") fail();
    return Object.freeze({ outcome: "opened", triageState: "open" });
  }
  if (row.outcome === "already_open") {
    const triageState = readMember(row.triageState, triageThreadStates);
    if (triageState === "unread") fail();
    return Object.freeze({ outcome: "already_open", triageState });
  }
  const outcome = readMember(row.outcome, [
    "actor_forbidden",
    "not_found",
  ] as const);
  if (row.triageState !== null) fail();
  return Object.freeze({ outcome });
}

const relabelKeys = [
  "labelEventId",
  "lastActorDisplayName",
  "outcome",
  "triageLockVersion",
  "wasReplayed",
] as const;

function mapRelabel(value: unknown): RelabelTriageThreadPortResult {
  const row = readSingleRow(value, relabelKeys);
  if (row.outcome === "relabelled") {
    // The acting Member is the last actor, so no name is returned.
    readNull(row.lastActorDisplayName);
    return Object.freeze({
      labelEventId: readUuid(row.labelEventId),
      outcome: "relabelled",
      triageLockVersion: readInteger(row.triageLockVersion, 1),
      wasReplayed: readBoolean(row.wasReplayed),
    });
  }
  if (row.outcome === "triage_conflict") {
    if (row.labelEventId !== null) fail();
    return readConflict(row);
  }
  const outcome = readMember(row.outcome, [
    "actor_forbidden",
    "awaiting_content",
    "idempotency_conflict",
    "invalid_request",
    "label_unchanged",
    "not_found",
    "thread_unmatched",
  ] as const);
  assertBareRefusal(row, "labelEventId");
  return Object.freeze({ outcome });
}

const annotateKeys = ["noteId", "outcome", "wasReplayed"] as const;

function mapAnnotate(value: unknown): AnnotateReplyLabelEventPortResult {
  const row = readSingleRow(value, annotateKeys);
  if (row.outcome === "annotated") {
    return Object.freeze({
      noteId: readUuid(row.noteId),
      outcome: "annotated",
      wasReplayed: readBoolean(row.wasReplayed),
    });
  }
  const outcome = readMember(row.outcome, [
    "actor_forbidden",
    "already_annotated",
    "invalid_request",
    "not_found",
    "not_your_correction",
  ] as const);
  // `already_annotated` names the note that already stands.
  if (outcome === "already_annotated") readUuid(row.noteId);
  else readNull(row.noteId);
  if (row.wasReplayed !== false) fail();
  return Object.freeze({ outcome });
}

const tagKeys = [
  "edgeCaseId",
  "lastActorDisplayName",
  "outcome",
  "triageLockVersion",
  "wasReplayed",
] as const;

function mapTag(value: unknown): TagTriageThreadPortResult {
  const row = readSingleRow(value, tagKeys);
  if (row.outcome === "tagged") {
    readNull(row.lastActorDisplayName);
    return Object.freeze({
      edgeCaseId: readUuid(row.edgeCaseId),
      outcome: "tagged",
      triageLockVersion: readInteger(row.triageLockVersion, 1),
      wasReplayed: readBoolean(row.wasReplayed),
    });
  }
  if (row.outcome === "triage_conflict") {
    if (row.edgeCaseId !== null) fail();
    return readConflict(row);
  }
  const outcome = readMember(row.outcome, [
    "actor_forbidden",
    "idempotency_conflict",
    "invalid_request",
    "invalid_tag",
    "not_found",
    "thread_unmatched",
  ] as const);
  assertBareRefusal(row, "edgeCaseId");
  return Object.freeze({ outcome });
}

export function createTriageThreadRepository(
  execute: TriageThreadQueryExecutor,
  createError: TriageErrorFactory = () =>
    new Error("Triage thread database unavailable."),
): TriageThreadCommandStorePort {
  return Object.freeze({
    async openTriageThread(command: OpenTriageThreadCommand) {
      try {
        const actor = readActor(command.actor);
        if (actor === null) {
          return Object.freeze({ outcome: "actor_forbidden" as const });
        }
        const conversationId = normalizeUuidInput(command.conversationId);
        const correlationId = normalizeUuidInput(command.correlationId);
        if (conversationId === null || correlationId === null) {
          return Object.freeze({ outcome: "not_found" as const });
        }
        const rows = await execute`
          select outcome, triage_state as "triageState"
          from private.open_triage_thread(
            ${actor.actorMemberId}::pg_catalog.uuid,
            ${actor.actorAuthUserId}::pg_catalog.uuid,
            ${conversationId}::pg_catalog.uuid,
            ${correlationId}::pg_catalog.uuid
          )
        `;
        return mapOpen(rows);
      } catch {
        throw createError();
      }
    },

    async relabelTriageThread(command: RelabelTriageThreadCommand) {
      try {
        const actor = readActor(command.actor);
        const conversationId = normalizeUuidInput(command.conversationId);
        const idempotencyKey = normalizeUuidInput(command.idempotencyKey);
        const correlationId = normalizeUuidInput(command.correlationId);
        if (
          actor === null ||
          conversationId === null ||
          idempotencyKey === null ||
          correlationId === null ||
          !isLockVersion(command.expectedLockVersion) ||
          !isReplyLabel(command.label)
        ) {
          return Object.freeze({ outcome: "invalid_request" as const });
        }
        const rows = await execute`
          select outcome, triage_lock_version as "triageLockVersion",
            last_actor_display_name as "lastActorDisplayName",
            label_event_id as "labelEventId", was_replayed as "wasReplayed"
          from private.relabel_triage_thread(
            ${actor.actorMemberId}::pg_catalog.uuid,
            ${actor.actorAuthUserId}::pg_catalog.uuid,
            ${conversationId}::pg_catalog.uuid,
            ${command.expectedLockVersion}::pg_catalog.int8,
            ${idempotencyKey}::pg_catalog.uuid,
            ${correlationId}::pg_catalog.uuid,
            ${command.label}::app.reply_label
          )
        `;
        return mapRelabel(rows);
      } catch {
        throw createError();
      }
    },

    async annotateReplyLabelEvent(command: AnnotateReplyLabelEventCommand) {
      try {
        const actor = readActor(command.actor);
        const labelEventId = normalizeUuidInput(command.labelEventId);
        const correlationId = normalizeUuidInput(command.correlationId);
        // The command normalises and bounds the note; the repository only
        // refuses what could never be one.
        if (
          actor === null ||
          labelEventId === null ||
          correlationId === null ||
          typeof command.note !== "string"
        ) {
          return Object.freeze({ outcome: "invalid_request" as const });
        }
        const rows = await execute`
          select outcome, note_id as "noteId", was_replayed as "wasReplayed"
          from private.annotate_reply_label_event(
            ${actor.actorMemberId}::pg_catalog.uuid,
            ${actor.actorAuthUserId}::pg_catalog.uuid,
            ${labelEventId}::pg_catalog.uuid,
            ${command.note}::pg_catalog.text,
            ${correlationId}::pg_catalog.uuid
          )
        `;
        return mapAnnotate(rows);
      } catch {
        throw createError();
      }
    },

    async tagTriageThread(command: TagTriageThreadCommand) {
      try {
        const actor = readActor(command.actor);
        const conversationId = normalizeUuidInput(command.conversationId);
        const idempotencyKey = normalizeUuidInput(command.idempotencyKey);
        const correlationId = normalizeUuidInput(command.correlationId);
        if (
          actor === null ||
          conversationId === null ||
          idempotencyKey === null ||
          correlationId === null ||
          !isLockVersion(command.expectedLockVersion) ||
          (command.detail !== null && typeof command.detail !== "string") ||
          (command.alternateAddress !== null &&
            typeof command.alternateAddress !== "string")
        ) {
          return Object.freeze({ outcome: "invalid_request" as const });
        }
        if (!(triageEdgeTags as readonly string[]).includes(command.type)) {
          return Object.freeze({ outcome: "invalid_tag" as const });
        }
        const rows = await execute`
          select outcome, triage_lock_version as "triageLockVersion",
            last_actor_display_name as "lastActorDisplayName",
            edge_case_id as "edgeCaseId", was_replayed as "wasReplayed"
          from private.tag_triage_thread(
            ${actor.actorMemberId}::pg_catalog.uuid,
            ${actor.actorAuthUserId}::pg_catalog.uuid,
            ${conversationId}::pg_catalog.uuid,
            ${command.expectedLockVersion}::pg_catalog.int8,
            ${idempotencyKey}::pg_catalog.uuid,
            ${correlationId}::pg_catalog.uuid,
            ${command.type}::pg_catalog.text,
            ${command.detail}::pg_catalog.text,
            ${command.alternateAddress}::pg_catalog.text
          )
        `;
        return mapTag(rows);
      } catch {
        throw createError();
      }
    },
  });
}
