import { rethrowLinkedInControlInventoryIncomplete } from "./linkedin-control-errors.ts";
import {
  unmatchedLinkCandidateQueryMaxLength,
  unmatchedLinkCandidateSearchLimit,
  unmatchedLinkEligibleMembershipStates,
  type DismissUnmatchedReplyCommand,
  type DismissUnmatchedReplyPortResult,
  type LinkUnmatchedReplyCommand,
  type LinkUnmatchedReplyPortResult,
  type SearchUnmatchedLinkCandidatesQuery,
  type SearchUnmatchedLinkCandidatesResult,
  type UnmatchedLinkCandidate,
  type UnmatchedReplyReadPort,
  type UnmatchedReplyStorePort,
} from "@provena/application";

import { isPublicationSerializationFailure } from "./publication-values.ts";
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
  readNull,
  readNullableString,
  readNullableUuid,
  readRecord,
  readSingleRow,
  readString,
  readTimestampText,
  readUuid,
  type TriageErrorFactory,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

export type TriageUnmatchedQueryExecutor = TriageQueryExecutor;

export type TriageUnmatchedRepository = UnmatchedReplyReadPort &
  UnmatchedReplyStorePort;

const linkKeys = [
  "conversationId",
  "lastActorDisplayName",
  "outcome",
  "triageLockVersion",
  "wasReplayed",
] as const;

function mapLink(value: unknown): LinkUnmatchedReplyPortResult {
  const row = readSingleRow(value, linkKeys);
  if (row.outcome === "linked") {
    readNull(row.lastActorDisplayName);
    return Object.freeze({
      conversationId: readUuid(row.conversationId),
      outcome: "linked",
      triageLockVersion: readInteger(row.triageLockVersion, 1),
      wasReplayed: readBoolean(row.wasReplayed),
    });
  }
  if (row.outcome === "already_linked") {
    // Someone else's link: the thread to follow, with whoever last moved it.
    readNullableString(row.lastActorDisplayName);
    if (row.wasReplayed !== false) fail();
    return Object.freeze({
      conversationId: readUuid(row.conversationId),
      outcome: "already_linked",
      triageLockVersion: readInteger(row.triageLockVersion, 0),
    });
  }
  if (row.outcome === "triage_conflict") {
    // The unmatched thread still stands, so it may be named; nothing follows it.
    readNullableUuid(row.conversationId);
    return readConflict(row);
  }
  const outcome = readMember(row.outcome, [
    "actor_forbidden",
    "candidate_not_on_role",
    "idempotency_conflict",
    "invalid_request",
    "membership_not_eligible",
    "not_found",
    "not_unmatched",
    "provider_connection_mismatch",
    "thread_closed",
  ] as const);
  // A refusal decided on the unmatched thread names it and its version; the
  // port exposes neither, because nothing is followed from a refusal.
  readNullableUuid(row.conversationId);
  assertBareRefusal({ ...row, conversationId: null }, "conversationId");
  return Object.freeze({ outcome });
}

const dismissKeys = [
  "edgeCaseId",
  "lastActorDisplayName",
  "outcome",
  "triageLockVersion",
  "wasReplayed",
] as const;

function mapDismiss(value: unknown): DismissUnmatchedReplyPortResult {
  const row = readSingleRow(value, dismissKeys);
  if (row.outcome === "dismissed") {
    readNull(row.lastActorDisplayName);
    return Object.freeze({
      edgeCaseId: readUuid(row.edgeCaseId),
      outcome: "dismissed",
      triageLockVersion: readInteger(row.triageLockVersion, 1),
      wasReplayed: readBoolean(row.wasReplayed),
    });
  }
  if (row.outcome === "triage_conflict") {
    readNull(row.edgeCaseId);
    return readConflict(row);
  }
  const outcome = readMember(row.outcome, [
    "actor_forbidden",
    "already_dismissed",
    "idempotency_conflict",
    "invalid_request",
    "not_found",
    "not_unmatched",
  ] as const);
  assertBareRefusal(row, "edgeCaseId");
  return Object.freeze({ outcome });
}

const candidateKeys = [
  "address",
  "candidacyId",
  "currentTitle",
  "membershipStatus",
  "name",
  "personId",
  "sameAddress",
] as const;

function readCandidate(value: unknown): UnmatchedLinkCandidate {
  const row = readRecord(value, candidateKeys);
  const address = readNullableString(row.address);
  const sameAddress = readBoolean(row.sameAddress);
  if (sameAddress && address === null) fail();
  return Object.freeze({
    address,
    candidacyId: readUuid(row.candidacyId),
    currentTitle: readNullableString(row.currentTitle),
    membershipStatus: readMember(
      row.membershipStatus,
      unmatchedLinkEligibleMembershipStates,
    ),
    name: readString(row.name),
    personId: readUuid(row.personId),
    sameAddress,
  });
}

function mapSearch(
  value: unknown,
  limit: number,
): SearchUnmatchedLinkCandidatesResult {
  if (!Array.isArray(value) || value.length !== 1) fail();
  const document = readRecord(value[0], ["result"]).result;
  if (!isRecord(document) || document.schemaVersion !== 1) fail();
  if (document.outcome !== "loaded") {
    readRecord(document, ["outcome", "schemaVersion"]);
    return Object.freeze({
      outcome: readMember(document.outcome, [
        "actor_forbidden",
        "invalid_request",
        "not_found",
        "role_unresolved",
      ] as const),
    });
  }
  readRecord(document, [
    "companyName",
    "generatedAt",
    "outcome",
    "roleId",
    "roleTitle",
    "rows",
    "schemaVersion",
    "senderAddress",
  ]);
  if (!Array.isArray(document.rows) || document.rows.length > limit) fail();
  const rows = document.rows.map(readCandidate);
  if (new Set(rows.map((row) => row.candidacyId)).size !== rows.length) {
    fail();
  }
  // Same-address rows come first.
  const firstOther = rows.findIndex((row) => !row.sameAddress);
  if (
    firstOther !== -1 &&
    rows.slice(firstOther).some((row) => row.sameAddress)
  ) {
    fail();
  }
  return Object.freeze({
    companyName: readString(document.companyName),
    generatedAt: readTimestampText(document.generatedAt),
    outcome: "loaded",
    roleId: readUuid(document.roleId),
    roleTitle: readString(document.roleTitle),
    rows: Object.freeze(rows),
    senderAddress: readNullableString(document.senderAddress),
  });
}

export function createTriageUnmatchedRepository(
  execute: TriageUnmatchedQueryExecutor,
  createError: TriageErrorFactory = () =>
    new Error("Triage unmatched reply database unavailable."),
): TriageUnmatchedRepository {
  return Object.freeze({
    async linkUnmatchedReply(command: LinkUnmatchedReplyCommand) {
      try {
        const actor = readActor(command.actor);
        const replyMessageId = normalizeUuidInput(command.replyMessageId);
        const candidacyId = normalizeUuidInput(command.candidacyId);
        const idempotencyKey = normalizeUuidInput(command.idempotencyKey);
        const correlationId = normalizeUuidInput(command.correlationId);
        if (
          actor === null ||
          replyMessageId === null ||
          candidacyId === null ||
          idempotencyKey === null ||
          correlationId === null ||
          !isLockVersion(command.expectedLockVersion) ||
          typeof command.classifierEnabled !== "boolean"
        ) {
          return Object.freeze({ outcome: "invalid_request" as const });
        }
        const rows = await execute`
          select outcome, triage_lock_version as "triageLockVersion",
            last_actor_display_name as "lastActorDisplayName",
            conversation_id as "conversationId", was_replayed as "wasReplayed"
          from private.link_unmatched_reply(
            ${actor.actorMemberId}::pg_catalog.uuid,
            ${actor.actorAuthUserId}::pg_catalog.uuid,
            ${replyMessageId}::pg_catalog.uuid,
            ${candidacyId}::pg_catalog.uuid,
            ${command.expectedLockVersion}::pg_catalog.int8,
            ${idempotencyKey}::pg_catalog.uuid,
            ${correlationId}::pg_catalog.uuid,
            ${command.classifierEnabled}::pg_catalog.bool
          )
        `;
        return mapLink(rows);
      } catch (error) {
        rethrowLinkedInControlInventoryIncomplete(error);
        // The link's scope lock refuses with a serialization failure when the
        // reply, membership or enrollment moved while it waited. The whole
        // transaction rolled back, so the Member is shown a conflict and may
        // retry; nothing is known about who moved it or to which version.
        if (isPublicationSerializationFailure(error)) {
          return Object.freeze({
            lastActorDisplayName: null,
            outcome: "triage_conflict" as const,
            triageLockVersion: command.expectedLockVersion,
          });
        }
        throw createError();
      }
    },

    async dismissUnmatchedReply(command: DismissUnmatchedReplyCommand) {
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
          (command.note !== null && typeof command.note !== "string")
        ) {
          return Object.freeze({ outcome: "invalid_request" as const });
        }
        const rows = await execute`
          select outcome, triage_lock_version as "triageLockVersion",
            last_actor_display_name as "lastActorDisplayName",
            edge_case_id as "edgeCaseId", was_replayed as "wasReplayed"
          from private.dismiss_unmatched_reply(
            ${actor.actorMemberId}::pg_catalog.uuid,
            ${actor.actorAuthUserId}::pg_catalog.uuid,
            ${conversationId}::pg_catalog.uuid,
            ${command.expectedLockVersion}::pg_catalog.int8,
            ${idempotencyKey}::pg_catalog.uuid,
            ${correlationId}::pg_catalog.uuid,
            ${command.note}::pg_catalog.text
          )
        `;
        return mapDismiss(rows);
      } catch {
        throw createError();
      }
    },

    async searchUnmatchedLinkCandidates(
      query: SearchUnmatchedLinkCandidatesQuery,
    ) {
      try {
        const actor = readActor(query.actor);
        if (actor === null) {
          return Object.freeze({ outcome: "actor_forbidden" as const });
        }
        if (
          !Number.isSafeInteger(query.limit) ||
          query.limit < 1 ||
          query.limit > unmatchedLinkCandidateSearchLimit ||
          (query.query !== null &&
            (typeof query.query !== "string" ||
              [...query.query].length > unmatchedLinkCandidateQueryMaxLength))
        ) {
          return Object.freeze({ outcome: "invalid_request" as const });
        }
        const conversationId = normalizeUuidInput(query.conversationId);
        if (conversationId === null) {
          return Object.freeze({ outcome: "not_found" as const });
        }
        const rows = await execute`
          select private.search_unmatched_link_candidates(
            ${actor.actorMemberId}::pg_catalog.uuid,
            ${actor.actorAuthUserId}::pg_catalog.uuid,
            ${conversationId}::pg_catalog.uuid,
            ${query.query}::pg_catalog.text,
            ${query.limit}::pg_catalog.int4
          ) as result
        `;
        return mapSearch(rows, query.limit);
      } catch {
        throw createError();
      }
    },
  });
}
