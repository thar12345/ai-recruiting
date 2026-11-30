import { rethrowLinkedInControlInventoryIncomplete } from "./linkedin-control-errors.ts";
import {
  triageSuppressionOutcomes,
  type CloseTriageThreadNotInterestedCommand,
  type CloseTriageThreadNotInterestedPortResult,
  type DeclineTriageThreadCommand,
  type DeclineTriageThreadPortResult,
  type LoadTriageSubmissionCardPreviewPortResult,
  type LoadTriageSubmissionCardPreviewQuery,
  type SubmitFromTriageCommand,
  type SubmitFromTriagePortResult,
  type TriageDecisionStorePort,
} from "@provena/application";

import {
  assertBareRefusal,
  fail,
  isLockVersion,
  isRecord,
  normalizeUuidInput,
  readActor,
  readBoolean,
  readConflict,
  readInteger,
  readMember,
  readString,
  readTimestampText,
  readNull,
  readNullableString,
  readRecord,
  readSingleRow,
  readUuid,
  type TriageErrorFactory,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

export type TriageDecisionQueryExecutor = TriageQueryExecutor;

/** The reason refusals both closing decisions share with the domain. */
const reasonRefusals = [
  "duplicate_chip",
  "reason_required",
  "text_too_long",
  "unknown_chip",
] as const;

const commonRefusals = [
  "actor_forbidden",
  "idempotency_conflict",
  "invalid_request",
  "not_found",
  "thread_closed",
  "thread_unmatched",
] as const;

type DecisionEnvelope = Readonly<{
  actor: Readonly<{ actorAuthUserId: string; actorMemberId: string }>;
  conversationId: string;
  correlationId: string;
  expectedLockVersion: number;
  idempotencyKey: string;
}>;

function readEnvelope(
  command: DeclineTriageThreadCommand | SubmitFromTriageCommand,
): DecisionEnvelope | null {
  const actor = readActor(command.actor);
  const conversationId = normalizeUuidInput(command.conversationId);
  const idempotencyKey = normalizeUuidInput(command.idempotencyKey);
  const correlationId = normalizeUuidInput(command.correlationId);
  if (
    actor === null ||
    conversationId === null ||
    idempotencyKey === null ||
    correlationId === null ||
    !isLockVersion(command.expectedLockVersion)
  ) {
    return null;
  }
  return {
    actor,
    conversationId,
    correlationId,
    expectedLockVersion: command.expectedLockVersion,
    idempotencyKey,
  };
}

/**
 * The chips travel as a JSON array for the SQL mirror of the domain's reason
 * rule, which decides unknown and duplicate chips against the Role Brain the
 * database holds; only a value that could never be a chip list is refused here.
 */
function readReason(
  command: DeclineTriageThreadCommand,
): Readonly<{ chips: string; text: string | null }> | null {
  if (
    !Array.isArray(command.chips) ||
    !command.chips.every((chip) => typeof chip === "string") ||
    (command.text !== null && typeof command.text !== "string")
  ) {
    return null;
  }
  return { chips: JSON.stringify(command.chips), text: command.text };
}

const declineKeys = [
  "feedbackEventId",
  "lastActorDisplayName",
  "outcome",
  "triageLockVersion",
  "wasReplayed",
] as const;

function mapDecline(value: unknown): DeclineTriageThreadPortResult {
  const row = readSingleRow(value, declineKeys);
  if (row.outcome === "declined") {
    // The acting Member is the last actor, so no name is returned.
    readNull(row.lastActorDisplayName);
    return Object.freeze({
      feedbackEventId: readUuid(row.feedbackEventId),
      outcome: "declined",
      triageLockVersion: readInteger(row.triageLockVersion, 1),
      wasReplayed: readBoolean(row.wasReplayed),
    });
  }
  if (row.outcome === "triage_conflict") {
    readNull(row.feedbackEventId);
    return readConflict(row);
  }
  const outcome = readMember(row.outcome, [
    ...commonRefusals,
    ...reasonRefusals,
  ]);
  assertBareRefusal(row, "feedbackEventId");
  return Object.freeze({ outcome });
}

const notInterestedKeys = [
  "feedbackEventId",
  "lastActorDisplayName",
  "outcome",
  "suppressionId",
  "suppressionOutcome",
  "triageLockVersion",
  "wasReplayed",
] as const;

function mapNotInterested(
  value: unknown,
): CloseTriageThreadNotInterestedPortResult {
  const row = readSingleRow(value, notInterestedKeys);
  if (row.outcome === "closed_not_interested") {
    readNull(row.lastActorDisplayName);
    return Object.freeze({
      feedbackEventId: readUuid(row.feedbackEventId),
      outcome: "closed_not_interested",
      suppressionId: readUuid(row.suppressionId),
      suppressionOutcome: readMember(
        row.suppressionOutcome,
        triageSuppressionOutcomes,
      ),
      triageLockVersion: readInteger(row.triageLockVersion, 1),
      wasReplayed: readBoolean(row.wasReplayed),
    });
  }
  // Nothing is suppressed unless the thread closes, in the same transaction.
  readNull(row.suppressionId);
  readNull(row.suppressionOutcome);
  if (row.outcome === "triage_conflict") {
    readNull(row.feedbackEventId);
    return readConflict(row);
  }
  const outcome = readMember(row.outcome, [
    ...commonRefusals,
    ...reasonRefusals,
    "no_suppression_identifier",
  ]);
  assertBareRefusal(row, "feedbackEventId");
  return Object.freeze({ outcome });
}

const submitKeys = [
  "lastActorDisplayName",
  "outcome",
  "submissionId",
  "triageLockVersion",
  "wasReplayed",
] as const;

function mapSubmit(value: unknown): SubmitFromTriagePortResult {
  const row = readSingleRow(value, submitKeys);
  if (row.outcome === "submitted") {
    readNull(row.lastActorDisplayName);
    return Object.freeze({
      outcome: "submitted",
      submissionId: readUuid(row.submissionId),
      triageLockVersion: readInteger(row.triageLockVersion, 1),
      wasReplayed: readBoolean(row.wasReplayed),
    });
  }
  if (row.outcome === "triage_conflict") {
    readNull(row.submissionId);
    return readConflict(row);
  }
  const outcome = readMember(row.outcome, [
    ...commonRefusals,
    "draft_already_submitted",
    "draft_not_usable",
    "role_brain_unapproved",
    "submission_in_flight",
    "client_passed_for_role",
    "intro_already_sent",
    "channel_unsupported",
  ]);
  assertBareRefusal(row, "submissionId");
  return Object.freeze({ outcome });
}

/**
 * An address the card links or loads must be https without credentials, the
 * same rule the delivery reader applies to the frozen presentation.
 */
function readCardHttpsUrl(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== "string" || value.length > 2048) fail();
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    fail();
  }
  if (url.protocol !== "https:" || url.username !== "" || url.password !== "") {
    fail();
  }
  return value;
}

function mapCardPreview(
  value: unknown,
): LoadTriageSubmissionCardPreviewPortResult {
  const row = readSingleRow(value, ["result"]);
  const document = row.result;
  if (!isRecord(document) || document.schemaVersion !== 1) fail();
  if (document.outcome !== "loaded") {
    readRecord(document, ["outcome", "schemaVersion"]);
    return Object.freeze({
      outcome: readMember(document.outcome, [
        "actor_forbidden",
        "invalid_request",
        "not_found",
        "thread_unmatched",
      ] as const),
    });
  }
  readRecord(document, ["card", "outcome", "schemaVersion", "transcript"]);
  const card = readRecord(document.card, [
    "candidateName",
    "cplFirstName",
    "headline",
    "linkedinUrl",
    "presentation",
    "roleTitle",
  ]);
  const presentation = readRecord(card.presentation, [
    "employerLogoUrl",
    "employerName",
    "photoUrl",
  ]);
  const transcript = readRecord(document.transcript, [
    "formatterVersion",
    "lines",
  ]);
  if (
    (transcript.formatterVersion !== 2 &&
      transcript.formatterVersion !== 3 &&
      transcript.formatterVersion !== 4) ||
    !Array.isArray(transcript.lines)
  ) {
    fail();
  }
  const lines = transcript.lines.map((value: unknown) => {
    const line = readRecord(value, ["at", "author", "body", "direction"]);
    return Object.freeze({
      at: readTimestampText(line.at),
      author: readString(line.author),
      body: readString(line.body),
      direction: readMember(line.direction, ["inbound", "outbound"] as const),
    });
  });
  return Object.freeze({
    card: Object.freeze({
      candidateName: readString(card.candidateName),
      cplFirstName: readString(card.cplFirstName),
      headline: readNullableString(card.headline),
      linkedinUrl: readCardHttpsUrl(card.linkedinUrl),
      presentation: Object.freeze({
        employerLogoUrl: readCardHttpsUrl(presentation.employerLogoUrl),
        employerName: readNullableString(presentation.employerName),
        photoUrl: readCardHttpsUrl(presentation.photoUrl),
      }),
      roleTitle: readString(card.roleTitle),
    }),
    outcome: "loaded",
    transcript: Object.freeze({
      formatterVersion: transcript.formatterVersion,
      lines: Object.freeze(lines),
    }),
  });
}

export function createTriageDecisionRepository(
  execute: TriageDecisionQueryExecutor,
  createError: TriageErrorFactory = () =>
    new Error("Triage decision database unavailable."),
): TriageDecisionStorePort {
  return Object.freeze({
    async declineTriageThread(command: DeclineTriageThreadCommand) {
      try {
        const envelope = readEnvelope(command);
        const reason = readReason(command);
        if (envelope === null || reason === null) {
          return Object.freeze({ outcome: "invalid_request" as const });
        }
        const rows = await execute`
          select outcome, triage_lock_version as "triageLockVersion",
            last_actor_display_name as "lastActorDisplayName",
            feedback_event_id as "feedbackEventId",
            was_replayed as "wasReplayed"
          from private.decline_triage_thread(
            ${envelope.actor.actorMemberId}::pg_catalog.uuid,
            ${envelope.actor.actorAuthUserId}::pg_catalog.uuid,
            ${envelope.conversationId}::pg_catalog.uuid,
            ${envelope.expectedLockVersion}::pg_catalog.int8,
            ${envelope.idempotencyKey}::pg_catalog.uuid,
            ${envelope.correlationId}::pg_catalog.uuid,
            ${reason.chips}::pg_catalog.jsonb,
            ${reason.text}::pg_catalog.text
          )
        `;
        return mapDecline(rows);
      } catch {
        throw createError();
      }
    },

    async closeTriageThreadNotInterested(
      command: CloseTriageThreadNotInterestedCommand,
    ) {
      try {
        const envelope = readEnvelope(command);
        const reason = readReason(command);
        if (envelope === null || reason === null) {
          return Object.freeze({ outcome: "invalid_request" as const });
        }
        const rows = await execute`
          select outcome, triage_lock_version as "triageLockVersion",
            last_actor_display_name as "lastActorDisplayName",
            feedback_event_id as "feedbackEventId",
            suppression_id as "suppressionId",
            suppression_outcome as "suppressionOutcome",
            was_replayed as "wasReplayed"
          from private.close_triage_thread_not_interested(
            ${envelope.actor.actorMemberId}::pg_catalog.uuid,
            ${envelope.actor.actorAuthUserId}::pg_catalog.uuid,
            ${envelope.conversationId}::pg_catalog.uuid,
            ${envelope.expectedLockVersion}::pg_catalog.int8,
            ${envelope.idempotencyKey}::pg_catalog.uuid,
            ${envelope.correlationId}::pg_catalog.uuid,
            ${reason.chips}::pg_catalog.jsonb,
            ${reason.text}::pg_catalog.text
          )
        `;
        return mapNotInterested(rows);
      } catch (error) {
        rethrowLinkedInControlInventoryIncomplete(error);
        throw createError();
      }
    },

    async submitFromTriage(command: SubmitFromTriageCommand) {
      try {
        const envelope = readEnvelope(command);
        const sourceDraftId =
          command.sourceDraftId === null
            ? null
            : normalizeUuidInput(command.sourceDraftId);
        // The command normalises and bounds the note; the repository refuses
        // only what could never be one.
        if (
          envelope === null ||
          typeof command.noteText !== "string" ||
          typeof command.removeEmployerLogo !== "boolean" ||
          (command.sourceDraftId !== null && sourceDraftId === null)
        ) {
          return Object.freeze({ outcome: "invalid_request" as const });
        }
        const rows = await execute`
          select outcome, triage_lock_version as "triageLockVersion",
            last_actor_display_name as "lastActorDisplayName",
            submission_id as "submissionId", was_replayed as "wasReplayed"
          from private.submit_from_triage(
            ${envelope.actor.actorMemberId}::pg_catalog.uuid,
            ${envelope.actor.actorAuthUserId}::pg_catalog.uuid,
            ${envelope.conversationId}::pg_catalog.uuid,
            ${envelope.expectedLockVersion}::pg_catalog.int8,
            ${envelope.idempotencyKey}::pg_catalog.uuid,
            ${envelope.correlationId}::pg_catalog.uuid,
            ${command.noteText}::pg_catalog.text,
            ${sourceDraftId}::pg_catalog.uuid,
            ${command.removeEmployerLogo}::pg_catalog.bool
          )
        `;
        return mapSubmit(rows);
      } catch {
        throw createError();
      }
    },

    async loadTriageSubmissionCardPreview(
      query: LoadTriageSubmissionCardPreviewQuery,
    ) {
      try {
        const actor = readActor(query.actor);
        if (actor === null) {
          return Object.freeze({ outcome: "actor_forbidden" as const });
        }
        const conversationId = normalizeUuidInput(query.conversationId);
        if (conversationId === null) {
          return Object.freeze({ outcome: "not_found" as const });
        }
        const rows = await execute`
          select private.load_triage_submission_card_preview(
            ${actor.actorMemberId}::pg_catalog.uuid,
            ${actor.actorAuthUserId}::pg_catalog.uuid,
            ${conversationId}::pg_catalog.uuid
          ) as result
        `;
        return mapCardPreview(rows);
      } catch {
        throw createError();
      }
    },
  });
}
