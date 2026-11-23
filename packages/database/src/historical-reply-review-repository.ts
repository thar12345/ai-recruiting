import { rethrowLinkedInControlInventoryIncomplete } from "./linkedin-control-errors.ts";
import type {
  HistoricalReplyReview,
  HistoricalReplyReviewCandidate,
  HistoricalReplyReviewPort,
  LoadHistoricalReplyReviewsQuery,
  LoadHistoricalReplyReviewsResult,
  ReviewHistoricalReplyCommand,
  ReviewHistoricalReplyResult,
} from "@provena/application";

import {
  fail,
  isLockVersion,
  isRecord,
  normalizeUuidInput,
  readActor,
  readBoolean,
  readInteger,
  readMember,
  readNullableString,
  readRecord,
  readSingleRow,
  readString,
  readTimestampText,
  readUuid,
  type TriageErrorFactory,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

function candidate(value: unknown): HistoricalReplyReviewCandidate {
  const row = readRecord(value, [
    "enrollmentId",
    "candidacyId",
    "roleId",
    "roleTitle",
    "companyName",
    "candidateName",
    "enrolledAt",
  ]);
  return Object.freeze({
    enrollmentId: readUuid(row.enrollmentId),
    candidacyId: readUuid(row.candidacyId),
    roleId: readUuid(row.roleId),
    roleTitle: readString(row.roleTitle),
    companyName: readString(row.companyName),
    candidateName: readString(row.candidateName),
    enrolledAt:
      row.enrolledAt === null ? null : readTimestampText(row.enrolledAt),
  });
}

function reply(value: unknown): HistoricalReplyReview {
  const row = readRecord(value, [
    "replyMessageId",
    "receivedAt",
    "senderAddress",
    "mailboxAddress",
    "candidates",
  ]);
  if (!Array.isArray(row.candidates)) fail();
  const candidates = row.candidates.map(candidate);
  if (
    new Set(candidates.map((entry) => entry.enrollmentId)).size !==
    candidates.length
  )
    fail();
  return Object.freeze({
    replyMessageId: readUuid(row.replyMessageId),
    receivedAt: readTimestampText(row.receivedAt),
    senderAddress: readNullableString(row.senderAddress),
    mailboxAddress: readNullableString(row.mailboxAddress),
    candidates: Object.freeze(candidates),
  });
}

function document(value: unknown): Readonly<Record<string, unknown>> {
  const result = readSingleRow(value, ["result"]).result;
  if (!isRecord(result)) fail();
  return result;
}

function loadResult(
  value: unknown,
  conversationId: string,
): LoadHistoricalReplyReviewsResult {
  const row = document(value);
  if (row.outcome !== "loaded") {
    readRecord(row, ["outcome"]);
    return Object.freeze({
      outcome: readMember(row.outcome, [
        "actor_forbidden",
        "invalid_request",
        "not_found",
      ]),
    });
  }
  readRecord(row, [
    "outcome",
    "conversationId",
    "triageLockVersion",
    "replies",
  ]);
  if (
    readUuid(row.conversationId) !== conversationId ||
    !Array.isArray(row.replies)
  )
    fail();
  const replies = row.replies.map(reply);
  if (
    new Set(replies.map((entry) => entry.replyMessageId)).size !==
    replies.length
  )
    fail();
  return Object.freeze({
    outcome: "loaded",
    conversationId,
    triageLockVersion: readInteger(row.triageLockVersion, 0),
    replies: Object.freeze(replies),
  });
}

function reviewResult(
  value: unknown,
  decision: "link" | "dismiss",
  conversationId: string,
): ReviewHistoricalReplyResult {
  const row = document(value);
  if (row.outcome === "reviewed") {
    readRecord(row, [
      "outcome",
      "conversationId",
      "triageLockVersion",
      "wasReplayed",
      "decision",
    ]);
    if (
      row.decision !== decision ||
      (decision === "dismiss" && row.conversationId !== conversationId)
    )
      fail();
    return Object.freeze({
      outcome: "reviewed",
      conversationId: readUuid(row.conversationId),
      triageLockVersion: readInteger(row.triageLockVersion, 1),
      wasReplayed: readBoolean(row.wasReplayed),
      decision: readMember(row.decision, ["link", "dismiss"]),
    });
  }
  if (row.outcome === "triage_conflict") {
    readRecord(row, ["outcome", "triageLockVersion", "lastActorDisplayName"]);
    return Object.freeze({
      outcome: "triage_conflict",
      triageLockVersion: readInteger(row.triageLockVersion, 0),
      lastActorDisplayName: readNullableString(row.lastActorDisplayName),
    });
  }
  readRecord(row, ["outcome"]);
  return Object.freeze({
    outcome: readMember(row.outcome, [
      "actor_forbidden",
      "invalid_request",
      "not_found",
      "not_pending",
      "owner_inactive",
      "candidate_not_eligible",
      "idempotency_conflict",
    ]),
  });
}

export function createHistoricalReplyReviewRepository(
  execute: TriageQueryExecutor,
  createError: TriageErrorFactory = () =>
    new Error("Historical reply review database unavailable."),
): HistoricalReplyReviewPort {
  return Object.freeze({
    async loadHistoricalReplyReviews(query: LoadHistoricalReplyReviewsQuery) {
      try {
        const actor = readActor(query.actor);
        const conversationId = normalizeUuidInput(query.conversationId);
        if (actor === null || conversationId === null)
          return Object.freeze({ outcome: "invalid_request" as const });
        return loadResult(
          await execute`
          select private.load_historical_reply_reviews(
            ${actor.actorMemberId}::pg_catalog.uuid, ${actor.actorAuthUserId}::pg_catalog.uuid,
            ${conversationId}::pg_catalog.uuid) as result`,
          conversationId,
        );
      } catch {
        throw createError();
      }
    },
    async reviewHistoricalReply(command: ReviewHistoricalReplyCommand) {
      try {
        const actor = readActor(command.actor);
        const conversationId = normalizeUuidInput(command.conversationId);
        const messageId = normalizeUuidInput(command.replyMessageId);
        const idempotencyKey = normalizeUuidInput(command.idempotencyKey);
        const correlationId = normalizeUuidInput(command.correlationId);
        const decision = command.decision;
        if (
          actor === null ||
          conversationId === null ||
          messageId === null ||
          idempotencyKey === null ||
          correlationId === null ||
          !isLockVersion(command.expectedLockVersion) ||
          typeof command.classifierEnabled !== "boolean" ||
          !isRecord(decision)
        )
          return Object.freeze({ outcome: "invalid_request" as const });
        let enrollmentId: string | null = null;
        let note: string | null = null;
        if (decision.kind === "link") {
          if (
            Object.keys(decision).length !== 2 ||
            normalizeUuidInput(decision.enrollmentId) === null
          )
            return Object.freeze({ outcome: "invalid_request" as const });
          enrollmentId = normalizeUuidInput(decision.enrollmentId);
        } else if (decision.kind === "dismiss") {
          if (
            Object.keys(decision).length !== 2 ||
            (decision.note !== null && typeof decision.note !== "string")
          )
            return Object.freeze({ outcome: "invalid_request" as const });
          note = decision.note?.normalize("NFC").trim() || null;
          if (note !== null && [...note].length > 2000)
            return Object.freeze({ outcome: "invalid_request" as const });
        } else return Object.freeze({ outcome: "invalid_request" as const });
        return reviewResult(
          await execute`
          select private.review_historical_reply(
            ${actor.actorMemberId}::pg_catalog.uuid, ${actor.actorAuthUserId}::pg_catalog.uuid,
            ${conversationId}::pg_catalog.uuid, ${messageId}::pg_catalog.uuid,
            ${enrollmentId}::pg_catalog.uuid, ${decision.kind}::pg_catalog.text,
            ${note}::pg_catalog.text, ${command.expectedLockVersion}::pg_catalog.int8,
            ${idempotencyKey}::pg_catalog.uuid, ${correlationId}::pg_catalog.uuid,
            ${command.classifierEnabled}::pg_catalog.bool) as result`,
          decision.kind,
          conversationId,
        );
      } catch (error) {
        rethrowLinkedInControlInventoryIncomplete(error);
        throw createError();
      }
    },
  });
}
