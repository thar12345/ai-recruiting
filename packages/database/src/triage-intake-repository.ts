import type {
  AcceptReplyHandoffCommand,
  AcceptReplyHandoffOutcome,
  ListReplyHandoffsDueForTriageQuery,
  ReplyHandoffAcknowledgementOutcome,
  ReplyHandoffDueForTriage,
  ReplyHandoffDuePort,
  ReplyIntakeStorePort,
} from "@provena/application";
import {
  replyClassificationStates,
  type ReplyClassificationState,
} from "@provena/domain";

import {
  fail,
  normalizeUuidInput,
  readMember,
  readNullableInteger,
  readNullableMember,
  readRows,
  readSingleRow,
  readUuid,
  type TriageErrorFactory,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

export type TriageIntakeQueryExecutor = TriageQueryExecutor;

export type TriageIntakeRepository = ReplyHandoffDuePort & ReplyIntakeStorePort;

/** `list_reply_handoffs_due_for_triage` returns nothing outside this range. */
const maximumDueLimit = 50;

/** `dispatch_generation` is a positive `integer`. */
const maximumGeneration = 2_147_483_647;

const acceptOutcomes = [
  "accepted",
  "already_accepted",
  "not_found",
] as const satisfies readonly AcceptReplyHandoffOutcome["outcome"][];

const acknowledgementOutcomes = [
  "accepted",
  "already_accepted",
  "not_found",
  "stale_generation",
] as const satisfies readonly ReplyHandoffAcknowledgementOutcome[];

const acceptKeys = [
  "acknowledgement",
  "classificationState",
  "dispatchGeneration",
  "outcome",
] as const;

const dueKeys = ["dispatchGeneration", "messageId"] as const;

type AcceptFacts = Readonly<{
  acknowledgement: ReplyHandoffAcknowledgementOutcome;
  classificationState: ReplyClassificationState | null;
  outcome: AcceptReplyHandoffOutcome["outcome"];
}>;

/**
 * No reply means nothing was accepted, acknowledged or classified, and a
 * reply that exists always has a classification state. With no generation
 * nothing could be acknowledged.
 */
function readAcceptFacts(
  row: Readonly<Record<string, unknown>>,
  dispatchGeneration: number | null,
): AcceptFacts {
  const outcome = readMember(row.outcome, acceptOutcomes);
  const acknowledgement = readMember(
    row.acknowledgement,
    acknowledgementOutcomes,
  );
  const classificationState = readNullableMember(
    row.classificationState,
    replyClassificationStates,
  );
  if (
    (outcome === "not_found") !== (classificationState === null) ||
    (outcome === "not_found" && acknowledgement !== "not_found") ||
    (dispatchGeneration === null &&
      acknowledgement !== "stale_generation" &&
      acknowledgement !== "not_found")
  ) {
    fail();
  }
  return { acknowledgement, classificationState, outcome };
}

function isValidNow(now: unknown): now is Date {
  return now instanceof Date && !Number.isNaN(now.getTime());
}

export function createTriageIntakeRepository(
  execute: TriageIntakeQueryExecutor,
  createError: TriageErrorFactory = () =>
    new Error("Triage intake database unavailable."),
): TriageIntakeRepository {
  return Object.freeze({
    async acceptReplyHandoff(command: AcceptReplyHandoffCommand) {
      try {
        const messageId = normalizeUuidInput(command.messageId);
        const correlationId = normalizeUuidInput(command.correlationId);
        const { dispatchGeneration } = command;
        if (
          correlationId === null ||
          (dispatchGeneration !== null &&
            (!Number.isSafeInteger(dispatchGeneration) ||
              dispatchGeneration < 1 ||
              dispatchGeneration > maximumGeneration)) ||
          typeof command.classifierEnabled !== "boolean" ||
          !isValidNow(command.now)
        ) {
          fail();
        }
        if (messageId === null) {
          return Object.freeze({
            acknowledgement: "not_found",
            classificationState: null,
            dispatchGeneration,
            outcome: "not_found",
          } satisfies AcceptReplyHandoffOutcome);
        }
        const rows = await execute`
          select outcome, acknowledgement,
            classification_state as "classificationState",
            dispatch_generation as "dispatchGeneration"
          from private.accept_reply_handoff(
            ${messageId}::pg_catalog.uuid,
            ${dispatchGeneration}::pg_catalog.int4,
            ${command.classifierEnabled}::pg_catalog.bool,
            ${command.now}::pg_catalog.timestamptz,
            ${correlationId}::pg_catalog.uuid
          )
        `;
        const row = readSingleRow(rows, acceptKeys);
        const facts = readAcceptFacts(row, dispatchGeneration);
        if (
          readNullableInteger(row.dispatchGeneration, 1) !== dispatchGeneration
        ) {
          fail();
        }
        return Object.freeze({
          ...facts,
          dispatchGeneration,
        } satisfies AcceptReplyHandoffOutcome);
      } catch {
        throw createError();
      }
    },

    async listReplyHandoffsDueForTriage(
      query: ListReplyHandoffsDueForTriageQuery,
    ) {
      try {
        if (
          !Number.isSafeInteger(query.limit) ||
          query.limit < 1 ||
          query.limit > maximumDueLimit ||
          !isValidNow(query.now)
        ) {
          fail();
        }
        const result = await execute`
          select message_id as "messageId",
            dispatch_generation as "dispatchGeneration"
          from private.list_reply_handoffs_due_for_triage(
            ${query.limit}::pg_catalog.int4,
            ${query.now}::pg_catalog.timestamptz
          )
        `;
        const rows = readRows(result, dueKeys);
        if (rows.length > query.limit) fail();
        const seen = new Set<string>();
        const due = rows.map((row) => {
          const messageId = readUuid(row.messageId);
          if (seen.has(messageId)) fail();
          seen.add(messageId);
          return Object.freeze({
            dispatchGeneration: readNullableInteger(row.dispatchGeneration, 1),
            messageId,
          } satisfies ReplyHandoffDueForTriage);
        });
        return Object.freeze(due);
      } catch {
        throw createError();
      }
    },
  });
}
