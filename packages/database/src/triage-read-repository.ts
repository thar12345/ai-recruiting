import {
  replyClassificationErrorCodes,
  triageInboxPageLimit,
  triageInboxScopes,
  triageReplyHandoffStates,
  triageThreadMessageSenderKinds,
  type LoadTriageCountsQuery,
  type LoadTriageInboxQuery,
  type TriageActor,
  type TriageBadgeResult,
  type TriageCountsResult,
  type TriageInboxCursor,
  type TriageInboxPageResult,
  type TriageInboxReadPort,
  type TriageInboxRow,
  type TriageThreadMessage,
  type TriageThreadResult,
  type TriageThreadView,
} from "@provena/application";
import {
  replyClassificationStates,
  replyLabelSources,
  replyLabels,
  replyMessageDirections,
  triageCloseOutcomes,
  triageConversationStatuses,
  triageEdgeTags,
  triageInboxTabs,
  triageThreadStates,
  type TriageThreadFacts,
} from "@provena/domain";

import {
  fail,
  isRecord,
  normalizeUuidInput,
  readBoolean,
  readInteger,
  readMember,
  readNull,
  readNullableInteger,
  readNullableMember,
  readNullableString,
  readNullableTimestampText,
  readNullableUuid,
  readRecord,
  readString,
  readTimestampText,
  readUuid,
  type TriageErrorFactory,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

export type TriageReadQueryExecutor = TriageQueryExecutor;

/** `load_triage_inbox` refuses a longer search as `invalid_request`. */
const maximumSearchLength = 200;

const acknowledgementOutcomes = [
  "accepted",
  "already_accepted",
  "not_found",
  "stale_generation",
] as const;

/** Every read answers exactly one `result` column holding its document. */
function readDocument(value: unknown): Readonly<Record<string, unknown>> {
  if (!Array.isArray(value) || value.length !== 1) fail();
  const row = readRecord(value[0], ["result"]);
  if (!isRecord(row.result) || row.result.schemaVersion !== 1) fail();
  return row.result;
}

function readRefusal<T extends string>(
  document: Readonly<Record<string, unknown>>,
  outcomes: readonly T[],
): Readonly<{ outcome: T }> {
  readRecord(document, ["outcome", "schemaVersion"]);
  return Object.freeze({ outcome: readMember(document.outcome, outcomes) });
}

function readActor(actor: TriageActor) {
  const actorMemberId = normalizeUuidInput(actor.actorMemberId);
  const actorAuthUserId = normalizeUuidInput(actor.actorAuthUserId);
  return actorMemberId === null || actorAuthUserId === null
    ? null
    : { actorAuthUserId, actorMemberId };
}

/** Bounded as the read bounds it: after trimming spaces, in characters. */
function readSearch(search: string | null): string | null | undefined {
  if (search === null) return null;
  if (
    typeof search !== "string" ||
    [...search.replaceAll(/^ +| +$/gu, "")].length > maximumSearchLength
  ) {
    return undefined;
  }
  return search;
}

function readNullableFilterId(value: string | null): string | null | undefined {
  return value === null ? null : (normalizeUuidInput(value) ?? undefined);
}

const factKeys = [
  "classificationJobLive",
  "classificationState",
  "closeOutcome",
  "currentLabel",
  "currentLabelSource",
  "edgeTag",
  "handledAt",
  "latestInboundContentAvailable",
  "latestReplyFromDifferentAddress",
  "providerStopPending",
  "reopenedAt",
  "status",
  "triageState",
] as const;

function readFacts(value: unknown): TriageThreadFacts {
  const facts = readRecord(value, factKeys);
  return Object.freeze({
    classificationJobLive: readBoolean(facts.classificationJobLive),
    classificationState: readMember(
      facts.classificationState,
      replyClassificationStates,
    ),
    closeOutcome: readNullableMember(facts.closeOutcome, triageCloseOutcomes),
    currentLabel: readNullableMember(facts.currentLabel, replyLabels),
    currentLabelSource: readNullableMember(
      facts.currentLabelSource,
      replyLabelSources,
    ),
    edgeTag: readNullableMember(facts.edgeTag, triageEdgeTags),
    handledAt: readNullableTimestampText(facts.handledAt),
    latestInboundContentAvailable: readBoolean(
      facts.latestInboundContentAvailable,
    ),
    latestReplyFromDifferentAddress: readBoolean(
      facts.latestReplyFromDifferentAddress,
    ),
    providerStopPending: readBoolean(facts.providerStopPending),
    reopenedAt: readNullableTimestampText(facts.reopenedAt),
    status: readMember(facts.status, triageConversationStatuses),
    triageState: readMember(facts.triageState, triageThreadStates),
  });
}

const cursorKeys = [
  "companyId",
  "conversationId",
  "groupLastActivityAt",
  "lastInboundAt",
  "roleId",
  "unread",
] as const;

function readCursor(value: unknown): TriageInboxCursor {
  const cursor = readRecord(value, cursorKeys);
  return Object.freeze({
    companyId: readNullableUuid(cursor.companyId),
    conversationId: readUuid(cursor.conversationId),
    groupLastActivityAt: readTimestampText(cursor.groupLastActivityAt),
    lastInboundAt: readTimestampText(cursor.lastInboundAt),
    roleId: readNullableUuid(cursor.roleId),
    unread: readBoolean(cursor.unread),
  });
}

/** A cursor goes back exactly as it came, so a drifted one is refused here. */
function isSendableCursor(cursor: TriageInboxCursor): boolean {
  try {
    readCursor(cursor);
    return true;
  } catch {
    return false;
  }
}

const inboxRowKeys = [
  "candidateName",
  "companyId",
  "companyName",
  "conversationId",
  "facts",
  "lastActivityAt",
  "latestMessageDirection",
  "receivingMailboxAddress",
  "roleId",
  "roleTitle",
  "senderAddress",
  "snippet",
  "subject",
  "unread",
] as const;

const maximumSnippetLength = 120;

function readInboxRow(value: unknown, query: LoadTriageInboxQuery) {
  const row = readRecord(value, inboxRowKeys);
  const facts = readFacts(row.facts);
  const snippet = readNullableString(row.snippet);
  const unread = readBoolean(row.unread);
  const companyId = readNullableUuid(row.companyId);
  const roleId = readNullableUuid(row.roleId);
  if (
    (snippet !== null && [...snippet].length > maximumSnippetLength) ||
    unread !== (facts.triageState === "unread") ||
    (facts.triageState === "handled" && !query.includeClosed) ||
    (query.companyId !== null && companyId !== query.companyId) ||
    (query.roleId !== null && roleId !== query.roleId) ||
    (facts.status === "unmatched"
      ? "unmatched"
      : (facts.currentLabel ?? "other")) !== query.tab ||
    (facts.status !== "unmatched" && (companyId === null || roleId === null))
  ) {
    fail();
  }
  return Object.freeze({
    candidateName: readNullableString(row.candidateName),
    companyId,
    companyName: readNullableString(row.companyName),
    conversationId: readUuid(row.conversationId),
    facts,
    lastActivityAt: readTimestampText(row.lastActivityAt),
    latestMessageDirection: readMember(
      row.latestMessageDirection,
      replyMessageDirections,
    ),
    receivingMailboxAddress: readNullableString(row.receivingMailboxAddress),
    roleId,
    roleTitle: readNullableString(row.roleTitle),
    senderAddress: readNullableString(row.senderAddress),
    snippet,
    subject: readNullableString(row.subject),
    unread,
  } satisfies TriageInboxRow);
}

function mapInbox(
  value: unknown,
  query: LoadTriageInboxQuery,
): TriageInboxPageResult {
  const document = readDocument(value);
  if (document.outcome !== "loaded") {
    return readRefusal(document, ["actor_forbidden", "invalid_request"]);
  }
  readRecord(document, [
    "actorHasAssignedRoles",
    "generatedAt",
    "nextCursor",
    "outcome",
    "rows",
    "schemaVersion",
  ]);
  if (!Array.isArray(document.rows) || document.rows.length > query.limit) {
    fail();
  }
  const rows = document.rows.map((row) => readInboxRow(row, query));
  if (new Set(rows.map((row) => row.conversationId)).size !== rows.length) {
    fail();
  }
  const nextCursor =
    document.nextCursor === null ? null : readCursor(document.nextCursor);
  if (
    nextCursor !== null &&
    (rows.length !== query.limit ||
      nextCursor.conversationId !== rows.at(-1)!.conversationId)
  ) {
    fail();
  }
  return Object.freeze({
    actorHasAssignedRoles: readBoolean(document.actorHasAssignedRoles),
    generatedAt: readTimestampText(document.generatedAt),
    nextCursor,
    outcome: "loaded",
    rows: Object.freeze(rows),
  });
}

function mapCounts(value: unknown): TriageCountsResult {
  const document = readDocument(value);
  if (document.outcome !== "loaded") {
    return readRefusal(document, ["actor_forbidden", "invalid_request"]);
  }
  readRecord(document, [
    "actorHasAssignedRoles",
    "counts",
    "generatedAt",
    "outcome",
    "schemaVersion",
  ]);
  const counts = readRecord(document.counts, triageInboxTabs);
  return Object.freeze({
    actorHasAssignedRoles: readBoolean(document.actorHasAssignedRoles),
    counts: Object.freeze({
      interested: readInteger(counts.interested, 0),
      not_interested: readInteger(counts.not_interested, 0),
      other: readInteger(counts.other, 0),
      unmatched: readInteger(counts.unmatched, 0),
    }),
    generatedAt: readTimestampText(document.generatedAt),
    outcome: "loaded",
  });
}

function mapBadge(value: unknown): TriageBadgeResult {
  const document = readDocument(value);
  if (document.outcome !== "loaded") {
    return readRefusal(document, ["actor_forbidden"]);
  }
  readRecord(document, ["count", "generatedAt", "outcome", "schemaVersion"]);
  return Object.freeze({
    count: readInteger(document.count, 0),
    generatedAt: readTimestampText(document.generatedAt),
    outcome: "loaded",
  });
}

const messageKeys = [
  "addressDiffers",
  "body",
  "contentAvailable",
  "direction",
  "isReply",
  "messageId",
  "occurredAt",
  "recipientAddress",
  "senderAddress",
  "senderDisplayName",
  "senderKind",
  "stepCount",
  "stepPosition",
  "subject",
] as const;

function readMessage(value: unknown): TriageThreadMessage {
  const message = readRecord(value, messageKeys);
  const body = readNullableString(message.body);
  const contentAvailable = readBoolean(message.contentAvailable);
  const direction = readMember(message.direction, replyMessageDirections);
  const senderKind = readMember(
    message.senderKind,
    triageThreadMessageSenderKinds,
  );
  const isReply = readBoolean(message.isReply);
  const addressDiffers = readBoolean(message.addressDiffers);
  const stepPosition = readNullableInteger(message.stepPosition, 1);
  const stepCount = readNullableInteger(message.stepCount, 1);
  const inboundKind =
    senderKind === "candidate" || senderKind === "unmatched_sender";
  if (
    (body !== null) !== contentAvailable ||
    inboundKind !== (direction === "inbound") ||
    (!isReply && addressDiffers) ||
    (stepPosition === null
      ? stepCount !== null
      : stepCount === null || stepPosition > stepCount)
  ) {
    fail();
  }
  return Object.freeze({
    addressDiffers,
    body,
    contentAvailable,
    direction,
    isReply,
    messageId: readUuid(message.messageId),
    occurredAt: readTimestampText(message.occurredAt),
    recipientAddress: readNullableString(message.recipientAddress),
    senderAddress: readNullableString(message.senderAddress),
    senderDisplayName: readNullableString(message.senderDisplayName),
    senderKind,
    stepCount,
    stepPosition,
    subject: readNullableString(message.subject),
  });
}

const threadKeys = [
  "acknowledgement",
  "actionRow",
  "availability",
  "candidacyId",
  "candidate",
  "classification",
  "closing",
  "companyId",
  "companyName",
  "conversationId",
  "edgeTag",
  "facts",
  "label",
  "latestReplyMessageId",
  "messages",
  "operatorTasks",
  "personId",
  "receivingMailboxAddress",
  "roleId",
  "roleTitle",
  "sequence",
  "status",
  "subject",
  "triageLockVersion",
  "triageState",
] as const;

function readThread(value: unknown, conversationId: string): TriageThreadView {
  const thread = readRecord(value, threadKeys);
  const facts = readFacts(thread.facts);
  const status = readMember(thread.status, triageConversationStatuses);
  const triageState = readMember(thread.triageState, triageThreadStates);
  if (
    readUuid(thread.conversationId) !== conversationId ||
    status !== facts.status ||
    triageState !== facts.triageState
  ) {
    fail();
  }

  const candidate =
    thread.candidate === null
      ? null
      : readRecord(thread.candidate, [
          "currentCompanyName",
          "currentTitle",
          "name",
          "suppressed",
        ]);
  const label = readRecord(thread.label, [
    "current",
    "latestMemberLabelEventId",
    "setAt",
    "setByMemberDisplayName",
    "source",
  ]);
  const classification = readRecord(thread.classification, [
    "attemptNumber",
    "errorCode",
    "jobLive",
    "predictedLabel",
    "rationale",
    "state",
  ]);
  const closing = readRecord(thread.closing, [
    "chips",
    "closeOutcome",
    "closeReasonSummary",
    "handledAt",
    "handledByDisplayName",
    "reopenedAt",
    "reopenedFromOutcome",
    "submissionId",
    "submissionNote",
    "text",
  ]);
  const acknowledgement = readRecord(thread.acknowledgement, [
    "handoffState",
    "outcome",
    "refused",
  ]);
  const sequence = readRecord(thread.sequence, ["heldRoles", "stoppedAt"]);
  const operatorTasks = readRecord(thread.operatorTasks, [
    "acknowledgementRefusedOpen",
    "handoffBudgetExhaustedOpen",
    "intakeFailedOpen",
    "stopUnconfirmedOpen",
    "threadIdentityConflictOpen",
    "unattributedInboundOpen",
  ]);
  const edgeTag =
    thread.edgeTag === null
      ? null
      : readRecord(thread.edgeTag, [
          "alternateAddress",
          "detail",
          "taggedAt",
          "taggedByDisplayName",
          "type",
        ]);
  const actionRow = readRecord(thread.actionRow, [
    "latestReplySendRefusalCode",
    "latestReplySendState",
    "mailboxUsable",
    "providerConnected",
    "replySendEnabled",
    "submissionInFlight",
  ]);
  const availability = readRecord(thread.availability, [
    "closingDetails",
    "replySend",
    "submission",
    "unmatchedLinking",
  ]);
  if (!Array.isArray(sequence.heldRoles) || !Array.isArray(thread.messages)) {
    fail();
  }
  const messages = thread.messages.map(readMessage);
  const latestReplyMessageId = readUuid(thread.latestReplyMessageId);
  const latestReply = messages.find(
    (message) => message.messageId === latestReplyMessageId,
  );
  const labelCurrent = readNullableMember(label.current, replyLabels);
  const labelSource = readNullableMember(label.source, replyLabelSources);
  const classificationState = readMember(
    classification.state,
    replyClassificationStates,
  );
  const edgeTagType =
    edgeTag === null ? null : readMember(edgeTag.type, triageEdgeTags);
  if (
    latestReply === undefined ||
    !latestReply.isReply ||
    latestReply.direction !== "inbound" ||
    new Set(messages.map((message) => message.messageId)).size !==
      messages.length ||
    classificationState !== facts.classificationState ||
    edgeTagType !== facts.edgeTag
  ) {
    fail();
  }

  return Object.freeze({
    acknowledgement: Object.freeze({
      handoffState: readNullableMember(
        acknowledgement.handoffState,
        triageReplyHandoffStates,
      ),
      outcome: readNullableMember(
        acknowledgement.outcome,
        acknowledgementOutcomes,
      ),
      refused: readBoolean(acknowledgement.refused),
    }),
    actionRow: Object.freeze({
      latestReplySendRefusalCode: readNull(
        actionRow.latestReplySendRefusalCode,
      ),
      latestReplySendState: readNull(actionRow.latestReplySendState),
      mailboxUsable: readNull(actionRow.mailboxUsable),
      providerConnected: readNull(actionRow.providerConnected),
      replySendEnabled: readNull(actionRow.replySendEnabled),
      submissionInFlight: readNull(actionRow.submissionInFlight),
    }),
    availability: Object.freeze({
      closingDetails: readBoolean(availability.closingDetails),
      replySend: readBoolean(availability.replySend),
      submission: readBoolean(availability.submission),
      unmatchedLinking: readBoolean(availability.unmatchedLinking),
    }),
    candidacyId: readNullableUuid(thread.candidacyId),
    candidate:
      candidate === null
        ? null
        : Object.freeze({
            currentCompanyName: readNullableString(
              candidate.currentCompanyName,
            ),
            currentTitle: readNullableString(candidate.currentTitle),
            name: readString(candidate.name),
            suppressed: readBoolean(candidate.suppressed),
          }),
    classification: Object.freeze({
      attemptNumber: readNullableInteger(classification.attemptNumber, 1),
      errorCode: readNullableMember(
        classification.errorCode,
        replyClassificationErrorCodes,
      ),
      jobLive: readBoolean(classification.jobLive),
      predictedLabel: readNullableMember(
        classification.predictedLabel,
        replyLabels,
      ),
      rationale: readNullableString(classification.rationale),
      state: classificationState,
    }),
    closing: Object.freeze({
      chips: readNull(closing.chips),
      closeOutcome: readNullableMember(
        closing.closeOutcome,
        triageCloseOutcomes,
      ),
      closeReasonSummary: readNull(closing.closeReasonSummary),
      handledAt: readNullableTimestampText(closing.handledAt),
      handledByDisplayName: readNullableString(closing.handledByDisplayName),
      reopenedAt: readNullableTimestampText(closing.reopenedAt),
      reopenedFromOutcome: readNullableMember(
        closing.reopenedFromOutcome,
        triageCloseOutcomes,
      ),
      submissionId: readNull(closing.submissionId),
      submissionNote: readNull(closing.submissionNote),
      text: readNull(closing.text),
    }),
    companyId: readNullableUuid(thread.companyId),
    companyName: readNullableString(thread.companyName),
    conversationId,
    edgeTag:
      edgeTag === null || edgeTagType === null
        ? null
        : Object.freeze({
            alternateAddress: readNullableString(edgeTag.alternateAddress),
            detail: readNullableString(edgeTag.detail),
            taggedAt: readTimestampText(edgeTag.taggedAt),
            taggedByDisplayName: readNullableString(
              edgeTag.taggedByDisplayName,
            ),
            type: edgeTagType,
          }),
    facts,
    label: Object.freeze({
      current: labelCurrent,
      latestMemberLabelEventId: readNullableUuid(
        label.latestMemberLabelEventId,
      ),
      setAt: readNullableTimestampText(label.setAt),
      setByMemberDisplayName: readNullableString(label.setByMemberDisplayName),
      source: labelSource,
    }),
    latestReplyMessageId,
    messages: Object.freeze(messages),
    operatorTasks: Object.freeze({
      acknowledgementRefusedOpen: readBoolean(
        operatorTasks.acknowledgementRefusedOpen,
      ),
      handoffBudgetExhaustedOpen: readBoolean(
        operatorTasks.handoffBudgetExhaustedOpen,
      ),
      intakeFailedOpen: readBoolean(operatorTasks.intakeFailedOpen),
      stopUnconfirmedOpen: readNull(operatorTasks.stopUnconfirmedOpen),
      threadIdentityConflictOpen: readBoolean(
        operatorTasks.threadIdentityConflictOpen,
      ),
      unattributedInboundOpen: readBoolean(
        operatorTasks.unattributedInboundOpen,
      ),
    }),
    personId: readNullableUuid(thread.personId),
    receivingMailboxAddress: readNullableString(thread.receivingMailboxAddress),
    roleId: readNullableUuid(thread.roleId),
    roleTitle: readNullableString(thread.roleTitle),
    sequence: Object.freeze({
      heldRoles: Object.freeze(
        sequence.heldRoles.map((heldRole) => {
          const role = readRecord(heldRole, ["roleId", "roleTitle"]);
          return Object.freeze({
            roleId: readUuid(role.roleId),
            roleTitle: readString(role.roleTitle),
          });
        }),
      ),
      stoppedAt: readNullableTimestampText(sequence.stoppedAt),
    }),
    status,
    subject: readNullableString(thread.subject),
    triageLockVersion: readInteger(thread.triageLockVersion, 0),
    triageState,
  });
}

function mapThread(value: unknown, conversationId: string): TriageThreadResult {
  const document = readDocument(value);
  if (document.outcome !== "loaded") {
    return readRefusal(document, [
      "actor_forbidden",
      "invalid_request",
      "not_found",
    ]);
  }
  readRecord(document, ["generatedAt", "outcome", "schemaVersion", "thread"]);
  return Object.freeze({
    generatedAt: readTimestampText(document.generatedAt),
    outcome: "loaded",
    thread: readThread(document.thread, conversationId),
  });
}

export function createTriageReadRepository(
  execute: TriageReadQueryExecutor,
  createError: TriageErrorFactory = () =>
    new Error("Triage read database unavailable."),
): TriageInboxReadPort {
  return Object.freeze({
    async loadTriageInbox(query: LoadTriageInboxQuery) {
      try {
        const actor = readActor(query.actor);
        if (actor === null) {
          return Object.freeze({ outcome: "actor_forbidden" as const });
        }
        const companyId = readNullableFilterId(query.companyId);
        const roleId = readNullableFilterId(query.roleId);
        const search = readSearch(query.search);
        if (
          companyId === undefined ||
          roleId === undefined ||
          search === undefined ||
          !(triageInboxScopes as readonly string[]).includes(query.scope) ||
          !(triageInboxTabs as readonly string[]).includes(query.tab) ||
          typeof query.includeClosed !== "boolean" ||
          !Number.isSafeInteger(query.limit) ||
          query.limit < 1 ||
          query.limit > triageInboxPageLimit ||
          (query.cursor !== null && !isSendableCursor(query.cursor))
        ) {
          return Object.freeze({ outcome: "invalid_request" as const });
        }
        const normalizedQuery = { ...query, companyId, roleId };
        const cursor =
          query.cursor === null
            ? null
            : JSON.stringify({
                companyId: query.cursor.companyId,
                conversationId: query.cursor.conversationId,
                groupLastActivityAt: query.cursor.groupLastActivityAt,
                lastInboundAt: query.cursor.lastInboundAt,
                roleId: query.cursor.roleId,
                unread: query.cursor.unread,
              });
        const rows = await execute`
          select private.load_triage_inbox(
            ${actor.actorMemberId}::pg_catalog.uuid,
            ${actor.actorAuthUserId}::pg_catalog.uuid,
            ${query.scope}::pg_catalog.text,
            ${query.tab}::pg_catalog.text,
            ${companyId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid,
            ${search}::pg_catalog.text,
            ${query.includeClosed}::pg_catalog.bool,
            ${cursor}::pg_catalog.jsonb,
            ${query.limit}::pg_catalog.int4
          ) as result
        `;
        return mapInbox(rows, normalizedQuery);
      } catch {
        throw createError();
      }
    },

    async loadTriageCounts(query: LoadTriageCountsQuery) {
      try {
        const actor = readActor(query.actor);
        if (actor === null) {
          return Object.freeze({ outcome: "actor_forbidden" as const });
        }
        const companyId = readNullableFilterId(query.companyId);
        const roleId = readNullableFilterId(query.roleId);
        const search = readSearch(query.search);
        if (
          companyId === undefined ||
          roleId === undefined ||
          search === undefined ||
          !(triageInboxScopes as readonly string[]).includes(query.scope)
        ) {
          return Object.freeze({ outcome: "invalid_request" as const });
        }
        const rows = await execute`
          select private.load_triage_counts(
            ${actor.actorMemberId}::pg_catalog.uuid,
            ${actor.actorAuthUserId}::pg_catalog.uuid,
            ${query.scope}::pg_catalog.text,
            ${companyId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid,
            ${search}::pg_catalog.text
          ) as result
        `;
        return mapCounts(rows);
      } catch {
        throw createError();
      }
    },

    async loadTriageBadge(actorInput: TriageActor) {
      try {
        const actor = readActor(actorInput);
        if (actor === null) {
          return Object.freeze({ outcome: "actor_forbidden" as const });
        }
        const rows = await execute`
          select private.load_triage_badge(
            ${actor.actorMemberId}::pg_catalog.uuid,
            ${actor.actorAuthUserId}::pg_catalog.uuid
          ) as result
        `;
        return mapBadge(rows);
      } catch {
        throw createError();
      }
    },

    async loadTriageThread(
      query: Readonly<{ actor: TriageActor; conversationId: string }>,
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
          select private.load_triage_thread(
            ${actor.actorMemberId}::pg_catalog.uuid,
            ${actor.actorAuthUserId}::pg_catalog.uuid,
            ${conversationId}::pg_catalog.uuid
          ) as result
        `;
        return mapThread(rows, conversationId);
      } catch {
        throw createError();
      }
    },
  });
}
