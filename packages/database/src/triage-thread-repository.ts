import {
  linkedInReplyQuarantineNoteMaxLength,
  type LinkedInReplyQuarantineStorePort,
  type ResolveLinkedInReplyQuarantineCommand,
  type ResolveLinkedInReplyQuarantineResult,
  type AnnotateReplyLabelEventCommand,
  type AnnotateReplyLabelEventPortResult,
  type OpenTriageThreadCommand,
  type OpenTriageThreadPortResult,
  type RelabelTriageThreadCommand,
  type RelabelTriageThreadPortResult,
  type TagTriageThreadCommand,
  type TagTriageThreadPortResult,
  type TriageThreadCommandStorePort,
} from "@provena/application";
import {
  isReplyLabel,
  triageEdgeTags,
  triageThreadStates,
} from "@provena/domain";

import {
  assertBareRefusal,
  fail,
  isLockVersion,
  normalizeUuidInput,
  readActor,
  readBoolean,
  readConflict,
  readInteger,
  readMember,
  readNull,
  isRecord,
  readRecord,
  readSingleRow,
  readUuid,
  type TriageErrorFactory,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

export type TriageThreadQueryExecutor = TriageQueryExecutor;

/**
 * `resolve_linkedin_reply_quarantine` answers one `result` document. A link
 * names the Role conversation the message joined; a dismissal names none.
 */
function mapResolveQuarantine(
  value: unknown,
  decision: "dismiss" | "link",
): ResolveLinkedInReplyQuarantineResult {
  const row = readSingleRow(value, ["result"]);
  if (!isRecord(row.result)) fail();
  const document = row.result;
  if (document.outcome === "resolved") {
    readRecord(document, [
      "conversationId",
      "decision",
      "outcome",
      "replayed",
      "version",
    ]);
    if (document.decision !== decision) fail();
    const version = readInteger(document.version, 2);
    const replayed = readBoolean(document.replayed);
    return decision === "link"
      ? Object.freeze({
          conversationId: readUuid(document.conversationId),
          decision,
          outcome: "resolved",
          replayed,
          version,
        })
      : Object.freeze({
          conversationId: readNull(document.conversationId),
          decision,
          outcome: "resolved",
          replayed,
          version,
        });
  }
  if (document.outcome === "quarantine_conflict") {
    readRecord(document, ["outcome", "version"]);
    return Object.freeze({
      outcome: "quarantine_conflict",
      version: readInteger(document.version, 1),
    });
  }
  readRecord(document, ["outcome"]);
  const outcome = readMember(document.outcome, [
    "already_resolved",
    "enrollment_not_offered",
    "idempotency_conflict",
    "incomplete",
    "invalid_request",
    "not_found",
    "actor_forbidden",
  ] as const);
  // Only a link captures a reply, so only a link can find the inventory short.
  if (outcome === "incomplete" && decision !== "link") fail();
  return Object.freeze({ outcome });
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
): TriageThreadCommandStorePort & LinkedInReplyQuarantineStorePort {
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
    async resolveLinkedInReplyQuarantine(
      command: ResolveLinkedInReplyQuarantineCommand,
    ) {
      try {
        const actor = readActor(command.actor);
        const observationId = normalizeUuidInput(command.observationId);
        const idempotencyKey = normalizeUuidInput(command.idempotencyKey);
        const correlationId = normalizeUuidInput(command.correlationId);
        const decision = command.decision;
        const enrollmentId =
          decision.kind === "link"
            ? normalizeUuidInput(decision.enrollmentId)
            : null;
        const note = decision.kind === "dismiss" ? decision.note : null;
        if (
          actor === null ||
          observationId === null ||
          idempotencyKey === null ||
          correlationId === null ||
          !isLockVersion(command.expectedVersion) ||
          command.expectedVersion < 1 ||
          (decision.kind !== "link" && decision.kind !== "dismiss") ||
          (decision.kind === "link" && enrollmentId === null) ||
          (note !== null &&
            (typeof note !== "string" ||
              [...note].length > linkedInReplyQuarantineNoteMaxLength))
        ) {
          return Object.freeze({ outcome: "invalid_request" as const });
        }
        const rows = await execute`
          select private.resolve_linkedin_reply_quarantine(
            ${actor.actorMemberId}::pg_catalog.uuid,
            ${actor.actorAuthUserId}::pg_catalog.uuid,
            ${observationId}::pg_catalog.uuid,
            ${decision.kind}::pg_catalog.text,
            ${enrollmentId}::pg_catalog.uuid,
            ${note}::pg_catalog.text,
            ${command.expectedVersion}::pg_catalog.int8,
            ${idempotencyKey}::pg_catalog.uuid,
            ${correlationId}::pg_catalog.uuid
          ) as result
        `;
        return mapResolveQuarantine(rows, decision.kind);
      } catch {
        throw createError();
      }
    },
  });
}
