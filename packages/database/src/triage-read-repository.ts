import {
  linkedInReplyQuarantinePageLimit,
  linkedInReplyQuarantineReasons,
  replyClassificationErrorCodes,
  roleSubmissionsAwaitingDeliveryLimit,
  triageChannels,
  triageCloseReasonSources,
  triageInboxPageLimit,
  triageInboxScopes,
  triageReplyHandoffStates,
  triageSubmissionReviewModes,
  triageReplySendClaimRefusals,
  triageReplySendFailureCodes,
  triageReplySendStatuses,
  triageThreadMessageSenderKinds,
  type LinkedInReplyQuarantine,
  type LinkedInReplyQuarantineReadPort,
  type LoadLinkedInReplyQuarantineDetailQuery,
  type LoadLinkedInReplyQuarantineDetailResult,
  type LoadLinkedInReplyQuarantinesQuery,
  type LoadLinkedInReplyQuarantinesResult,
  type LoadTriageCountsQuery,
  type RoleSubmissionsAwaitingDeliveryResult,
  type RoleSubmissionsReadPort,
  type LoadTriageInboxQuery,
  type TriageActor,
  type TriageBadgeResult,
  type TriageClosingChip,
  type TriageCountsResult,
  type TriageInboxCursor,
  type TriageInboxPageResult,
  type TriageInboxReadPort,
  type TriageInboxRow,
  type TriageThreadMessage,
  type TriageThreadReplySendView,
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
  triageDeclineChips,
  triageEdgeTags,
  triageInboxTabs,
  triageNotInterestedChips,
  triageThreadStates,
  type TriageCloseOutcome,
  type TriageThreadFacts,
} from "@provena/domain";

import {
  fail,
  isRecord,
  normalizeUuidInput,
  readActor,
  readBoolean,
  readInteger,
  readMember,
  readNonEmptyString,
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
  "channel",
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
  const hasPendingReview =
    isRecord(value) && Object.hasOwn(value, "pendingHistoricalReplyReview");
  const row = readRecord(
    value,
    hasPendingReview
      ? [...inboxRowKeys, "pendingHistoricalReplyReview"]
      : inboxRowKeys,
  );
  if (hasPendingReview && row.pendingHistoricalReplyReview !== true) fail();
  const facts = readFacts(row.facts);
  const snippet = readNullableString(row.snippet);
  const unread = readBoolean(row.unread);
  const companyId = readNullableUuid(row.companyId);
  const roleId = readNullableUuid(row.roleId);
  const channel = readMember(row.channel, triageChannels);
  // A LinkedIn reply is never unmatched (an unattributed message is held for
  // review, not given a conversation) and has none of email's address facts.
  if (
    channel === "linkedin" &&
    (row.receivingMailboxAddress !== null ||
      row.senderAddress !== null ||
      row.subject !== null ||
      facts.status === "unmatched" ||
      facts.latestReplyFromDifferentAddress ||
      facts.providerStopPending)
  ) {
    fail();
  }
  if (
    (snippet !== null && [...snippet].length > maximumSnippetLength) ||
    unread !== (facts.triageState === "unread") ||
    (facts.triageState === "handled" &&
      !query.includeClosed &&
      !hasPendingReview) ||
    (query.companyId !== null && companyId !== query.companyId) ||
    (query.roleId !== null && roleId !== query.roleId) ||
    (facts.status === "unmatched"
      ? "unmatched"
      : (facts.currentLabel ?? "other")) !== query.tab ||
    (facts.status !== "unmatched" && (companyId === null || roleId === null))
  ) {
    fail();
  }
  const shared = {
    ...(hasPendingReview
      ? { pendingHistoricalReplyReview: true as const }
      : {}),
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
    roleId,
    roleTitle: readNullableString(row.roleTitle),
    snippet,
    unread,
  };
  return Object.freeze(
    channel === "linkedin"
      ? ({
          ...shared,
          channel,
          receivingMailboxAddress: null,
          senderAddress: null,
          subject: null,
        } satisfies TriageInboxRow)
      : ({
          ...shared,
          channel,
          receivingMailboxAddress: readNullableString(
            row.receivingMailboxAddress,
          ),
          senderAddress: readNullableString(row.senderAddress),
          subject: readNullableString(row.subject),
        } satisfies TriageInboxRow),
  );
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
    "linkedinReviewCount",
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
    linkedinReviewCount: readInteger(document.linkedinReviewCount, 0),
    outcome: "loaded",
  });
}

function mapBadge(value: unknown): TriageBadgeResult {
  const document = readDocument(value);
  if (document.outcome !== "loaded") {
    return readRefusal(document, ["actor_forbidden"]);
  }
  readRecord(document, [
    "count",
    "generatedAt",
    "linkedinReviewCount",
    "outcome",
    "schemaVersion",
  ]);
  return Object.freeze({
    count: readInteger(document.count, 0),
    generatedAt: readTimestampText(document.generatedAt),
    linkedinReviewCount: readInteger(document.linkedinReviewCount, 0),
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

/**
 * The reasons a closing decision recorded. A standard chip must belong to the
 * outcome's own closed set, and only a Decline can name a Role Brain
 * anti-pattern, by its item id and with the text it had.
 */
function readClosingChips(
  value: unknown,
  closeOutcome: TriageCloseOutcome | null,
): readonly TriageClosingChip[] | null {
  if (value === null) return null;
  // A reason given as text alone records no chips, which reads as an empty list.
  if (
    !Array.isArray(value) ||
    (closeOutcome !== "declined" && closeOutcome !== "not_interested")
  ) {
    fail();
  }
  const standardChips: readonly string[] =
    closeOutcome === "declined" ? triageDeclineChips : triageNotInterestedChips;
  const chips = value.map((candidate): TriageClosingChip => {
    const chip = readRecord(candidate, ["code", "kind", "label"]);
    if (chip.kind === "standard") {
      readNull(chip.label);
      return Object.freeze({
        code: readMember(chip.code, standardChips),
        kind: "standard",
        label: null,
      });
    }
    if (chip.kind !== "anti_pattern" || closeOutcome !== "declined") fail();
    return Object.freeze({
      code: readUuid(chip.code),
      kind: "anti_pattern",
      label: readNonEmptyString(chip.label),
    });
  });
  if (new Set(chips.map((chip) => chip.code)).size !== chips.length) fail();
  return Object.freeze(chips);
}

const replySendErrorCodes = [
  ...new Set([...triageReplySendClaimRefusals, ...triageReplySendFailureCodes]),
];

function readReplySend(value: unknown): TriageThreadReplySendView | null {
  if (value === null) return null;
  const send = readRecord(value, [
    "ambiguous",
    "bodyText",
    "createdAt",
    "errorCode",
    "isIntro",
    "live",
    "onThisThread",
    "sendId",
    "sentAt",
    "sentByMemberDisplayName",
    "status",
  ]);
  const status = readMember(send.status, triageReplySendStatuses);
  const kept = status === "refused" || status === "failed";
  const view = Object.freeze({
    ambiguous: readBoolean(send.ambiguous),
    bodyText: kept
      ? readNonEmptyString(send.bodyText)
      : readNull(send.bodyText),
    createdAt: readTimestampText(send.createdAt),
    errorCode: kept
      ? readMember(send.errorCode, replySendErrorCodes)
      : readNull(send.errorCode),
    isIntro: readBoolean(send.isIntro),
    live: readBoolean(send.live),
    onThisThread: readBoolean(send.onThisThread),
    sendId: readUuid(send.sendId),
    sentAt:
      status === "sent"
        ? readTimestampText(send.sentAt)
        : readNull(send.sentAt),
    sentByMemberDisplayName: readNullableString(send.sentByMemberDisplayName),
    status,
  });
  // The send table's own rules: live until settled, ambiguous only as a status.
  if (
    view.ambiguous !== (status === "ambiguous") ||
    view.live !==
      (status === "queued" || status === "claimed" || status === "ambiguous")
  ) {
    fail();
  }
  return view;
}

/**
 * The action row's reply-send facts, or null when every one is null (an
 * unmatched thread, or a database before reply sending). Partly present facts
 * are a drifted shape.
 */
function readReplySendFacts(actionRow: Readonly<Record<string, unknown>>) {
  const keys = [
    "latestReplySend",
    "mailboxUsable",
    "providerConnected",
    "recipientSuppressed",
    "recipientUnverified",
    "replyComposer",
    "replySendBlockedBySiblingThread",
  ] as const;
  if (keys.every((key) => actionRow[key] === null)) return null;
  const composer = readRecord(actionRow.replyComposer, [
    "answerableReplyMessageId",
    "sender",
    "subject",
  ]);
  const sender =
    composer.sender === null
      ? null
      : readRecord(composer.sender, [
          "address",
          "firstName",
          "lastName",
          "title",
        ]);
  const latestReplySend = readReplySend(actionRow.latestReplySend);
  const replySendBlockedBySiblingThread = readBoolean(
    actionRow.replySendBlockedBySiblingThread,
  );
  // A send live on this thread is not a sibling's.
  if (
    replySendBlockedBySiblingThread &&
    latestReplySend !== null &&
    latestReplySend.live &&
    latestReplySend.onThisThread
  ) {
    fail();
  }
  return Object.freeze({
    latestReplySend,
    introSendEligible: readBoolean(actionRow.introSendEligible),
    mailboxUsable: readBoolean(actionRow.mailboxUsable),
    providerConnected: readBoolean(actionRow.providerConnected),
    recipientSuppressed: readBoolean(actionRow.recipientSuppressed),
    recipientUnverified: readBoolean(actionRow.recipientUnverified),
    replyComposer: Object.freeze({
      answerableReplyMessageId: readNullableUuid(
        composer.answerableReplyMessageId,
      ),
      sender:
        sender === null
          ? null
          : Object.freeze({
              address: readNonEmptyString(sender.address),
              firstName: readNonEmptyString(sender.firstName),
              lastName: readNonEmptyString(sender.lastName),
              title: readNonEmptyString(sender.title),
            }),
      subject: readNullableString(composer.subject),
    }),
    replySendBlockedBySiblingThread,
  });
}

const threadKeys = [
  "acknowledgement",
  "actionRow",
  "availability",
  "candidacyId",
  "candidate",
  "channel",
  "classification",
  "closing",
  "companyId",
  "companyName",
  "companySlug",
  "conversationId",
  "declineAntiPatterns",
  "edgeTag",
  "facts",
  "label",
  "latestReplyMessageId",
  "messages",
  "operatorTasks",
  "personId",
  "receivingMailboxAddress",
  "roleId",
  "roleSchedulingUrl",
  "roleTitle",
  "introSentAt",
  "sequence",
  "status",
  "subject",
  "triageLockVersion",
  "triageState",
] as const;

function readThread(value: unknown, conversationId: string): TriageThreadView {
  // A LinkedIn thread adds the owner fact and the one submission fact its
  // missing Email action row would otherwise carry.
  const channel = readMember(
    isRecord(value) ? value.channel : undefined,
    triageChannels,
  );
  const thread = readRecord(
    value,
    channel === "linkedin"
      ? [...threadKeys, "ownerActive", "submissionInFlight"]
      : threadKeys,
  );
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
    "closeReasonSource",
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
  // A LinkedIn thread has no reply-send or submission facts at all.
  const actionRow =
    channel === "linkedin"
      ? readNull(thread.actionRow)
      : readRecord(thread.actionRow, [
          "latestReplySend",
          "introSendEligible",
          "mailboxUsable",
          "providerConnected",
          "recipientSuppressed",
          "recipientUnverified",
          "replyComposer",
          "replySendBlockedBySiblingThread",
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
  const closingDetailsAvailable = readBoolean(availability.closingDetails);
  const submissionAvailable = readBoolean(availability.submission);
  const closeOutcome = readNullableMember(
    closing.closeOutcome,
    triageCloseOutcomes,
  );
  const reopenedFromOutcome = readNullableMember(
    closing.reopenedFromOutcome,
    triageCloseOutcomes,
  );
  const closeReasonSummary = readNullableString(closing.closeReasonSummary);
  const closeReasonSource = readNullableMember(
    closing.closeReasonSource,
    triageCloseReasonSources,
  );
  const chips = readClosingChips(closing.chips, closeOutcome);
  const closingText = readNullableString(closing.text);
  const submissionId = readNullableUuid(closing.submissionId);
  const submissionNote = readNullableString(closing.submissionNote);
  const stopUnconfirmedOpen =
    operatorTasks.stopUnconfirmedOpen === null
      ? null
      : readBoolean(operatorTasks.stopUnconfirmedOpen);
  const submissionInFlight =
    actionRow === null || actionRow.submissionInFlight === null
      ? null
      : readBoolean(actionRow.submissionInFlight);
  const replySendAvailable = readBoolean(availability.replySend);
  const replySendFacts =
    actionRow === null ? null : readReplySendFacts(actionRow);
  if (
    channel === "linkedin" &&
    (status === "unmatched" ||
      replySendAvailable ||
      readBoolean(availability.unmatchedLinking) ||
      thread.subject !== null ||
      thread.receivingMailboxAddress !== null ||
      messages.some(
        (message) =>
          message.senderAddress !== null || message.recipientAddress !== null,
      ))
  ) {
    fail();
  }
  const companyId = readNullableUuid(thread.companyId);
  const companySlug = readNullableString(thread.companySlug);
  if (!Array.isArray(thread.declineAntiPatterns)) {
    readNull(thread.declineAntiPatterns);
  }
  const declineAntiPatterns = Array.isArray(thread.declineAntiPatterns)
    ? Object.freeze(
        thread.declineAntiPatterns.map((candidate) => {
          const item = readRecord(candidate, ["itemId", "text"]);
          return Object.freeze({
            itemId: readUuid(item.itemId),
            text: readNonEmptyString(item.text),
          });
        }),
      )
    : null;
  // A group whose writer is unavailable reads null rather than "none", and
  // each available fact is only as present as the record it is read from.
  if (
    (!closingDetailsAvailable &&
      (chips !== null ||
        closeReasonSummary !== null ||
        closeReasonSource !== null ||
        closingText !== null ||
        stopUnconfirmedOpen !== null)) ||
    (closingDetailsAvailable && stopUnconfirmedOpen === null) ||
    // A current read may turn the Submit action off for an inactive owner
    // while retaining the already-recorded submission and closing facts.
    (!submissionAvailable &&
      !closingDetailsAvailable &&
      (submissionId !== null ||
        submissionNote !== null ||
        submissionInFlight !== null)) ||
    (closeReasonSummary === null) !== (closeReasonSource === null) ||
    (closeReasonSummary !== null && closeOutcome === null) ||
    (closingText !== null &&
      closeOutcome !== "declined" &&
      closeOutcome !== "not_interested" &&
      closeOutcome !== "dismissed") ||
    (submissionId === null) !== (submissionNote === null) ||
    (submissionId !== null &&
      closeOutcome !== "submitted" &&
      reopenedFromOutcome !== "submitted") ||
    (stopUnconfirmedOpen === true && closeOutcome !== "not_interested") ||
    (status === "unmatched" &&
      (submissionInFlight !== null || declineAntiPatterns !== null)) ||
    // Reply-send facts exist exactly for a matched email thread once reply
    // sending is available.
    (channel === "email" &&
      (replySendFacts !== null) !==
        (replySendAvailable && status !== "unmatched")) ||
    (companyId === null && companySlug !== null) ||
    (declineAntiPatterns !== null &&
      new Set(declineAntiPatterns.map((item) => item.itemId)).size !==
        declineAntiPatterns.length)
  ) {
    fail();
  }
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

  const shared = {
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
    availability: Object.freeze({
      closingDetails: closingDetailsAvailable,
      replySend: replySendAvailable,
      submission: submissionAvailable,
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
      chips,
      closeOutcome,
      closeReasonSource,
      closeReasonSummary,
      handledAt: readNullableTimestampText(closing.handledAt),
      handledByDisplayName: readNullableString(closing.handledByDisplayName),
      reopenedAt: readNullableTimestampText(closing.reopenedAt),
      reopenedFromOutcome,
      submissionId,
      submissionNote,
      text: closingText,
    }),
    companyId,
    companyName: readNullableString(thread.companyName),
    companySlug,
    conversationId,
    declineAntiPatterns,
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
      stopUnconfirmedOpen,
      threadIdentityConflictOpen: readBoolean(
        operatorTasks.threadIdentityConflictOpen,
      ),
      unattributedInboundOpen: readBoolean(
        operatorTasks.unattributedInboundOpen,
      ),
    }),
    personId: readNullableUuid(thread.personId),
    roleId: readNullableUuid(thread.roleId),
    roleSchedulingUrl: readNullableString(thread.roleSchedulingUrl),
    roleTitle: readNullableString(thread.roleTitle),
    introSentAt: readNullableTimestampText(thread.introSentAt),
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
    triageLockVersion: readInteger(thread.triageLockVersion, 0),
    triageState,
  };
  if (channel === "linkedin") {
    return Object.freeze({
      ...shared,
      actionRow: null,
      channel,
      ownerActive: readBoolean(thread.ownerActive),
      receivingMailboxAddress: null,
      subject: null,
      submissionInFlight: readBoolean(thread.submissionInFlight),
    });
  }
  return Object.freeze({
    ...shared,
    actionRow: Object.freeze({
      latestReplySend: replySendFacts?.latestReplySend ?? null,
      introSendEligible: replySendFacts?.introSendEligible ?? false,
      mailboxUsable: replySendFacts?.mailboxUsable ?? null,
      providerConnected: replySendFacts?.providerConnected ?? null,
      recipientSuppressed: replySendFacts?.recipientSuppressed ?? null,
      recipientUnverified: replySendFacts?.recipientUnverified ?? null,
      replyComposer: replySendFacts?.replyComposer ?? null,
      replySendBlockedBySiblingThread:
        replySendFacts?.replySendBlockedBySiblingThread ?? null,
      submissionInFlight,
    }),
    channel,
    receivingMailboxAddress: readNullableString(thread.receivingMailboxAddress),
    subject: readNullableString(thread.subject),
  });
}

const awaitingDeliveryRowKeys = [
  "candidacyId",
  "candidateName",
  "conversationId",
  "reviewMode",
  "submissionId",
  "submittedAt",
  "submittedByDisplayName",
] as const;

function mapAwaitingDelivery(
  value: unknown,
): RoleSubmissionsAwaitingDeliveryResult {
  const document = readDocument(value);
  if (document.outcome !== "loaded") {
    return readRefusal(document, [
      "actor_forbidden",
      "invalid_request",
      "not_found",
    ]);
  }
  readRecord(document, ["generatedAt", "outcome", "rows", "schemaVersion"]);
  if (
    !Array.isArray(document.rows) ||
    document.rows.length > roleSubmissionsAwaitingDeliveryLimit
  ) {
    fail();
  }
  const rows = document.rows.map((candidate) => {
    const row = readRecord(candidate, awaitingDeliveryRowKeys);
    return Object.freeze({
      candidacyId: readUuid(row.candidacyId),
      candidateName: readString(row.candidateName),
      conversationId: readUuid(row.conversationId),
      reviewMode: readMember(row.reviewMode, triageSubmissionReviewModes),
      submissionId: readUuid(row.submissionId),
      submittedAt: readTimestampText(row.submittedAt),
      submittedByDisplayName: readNullableString(row.submittedByDisplayName),
    });
  });
  if (new Set(rows.map((row) => row.submissionId)).size !== rows.length) {
    fail();
  }
  // A candidacy has at most one submission in flight.
  if (new Set(rows.map((row) => row.candidacyId)).size !== rows.length) {
    fail();
  }
  return Object.freeze({
    generatedAt: readTimestampText(document.generatedAt),
    outcome: "loaded",
    rows: Object.freeze(rows),
  });
}

/** The quarantine doors answer one `result` document with no schema version. */
function readQuarantineDocument(
  value: unknown,
): Readonly<Record<string, unknown>> {
  if (!Array.isArray(value) || value.length !== 1) fail();
  const row = readRecord(value[0], ["result"]);
  if (!isRecord(row.result)) fail();
  return row.result;
}

function readQuarantineVersion(value: unknown): number {
  return readInteger(value, 1);
}

const quarantineChoiceKeys = [
  "candidacyId",
  "candidateName",
  "companyId",
  "companyName",
  "enrollmentId",
  "enrollmentStatus",
  "roleId",
  "roleTitle",
] as const;

const quarantineRowKeys = [
  "candidateName",
  "candidates",
  "companyId",
  "companyName",
  "contentAvailable",
  "observationId",
  "occurredAt",
  "reasonCode",
  "reducedAt",
  "roleId",
  "roleTitle",
  "version",
] as const;

function readQuarantineChoices(value: unknown) {
  if (!Array.isArray(value)) fail();
  const choices = value.map((candidate) => {
    const choice = readRecord(candidate, quarantineChoiceKeys);
    return Object.freeze({
      candidacyId: readUuid(choice.candidacyId),
      candidateName: readString(choice.candidateName),
      companyId: readUuid(choice.companyId),
      companyName: readString(choice.companyName),
      enrollmentId: readUuid(choice.enrollmentId),
      enrollmentStatus: readNonEmptyString(choice.enrollmentStatus),
      roleId: readUuid(choice.roleId),
      roleTitle: readString(choice.roleTitle),
    });
  });
  if (
    new Set(choices.map((choice) => choice.enrollmentId)).size !==
    choices.length
  ) {
    fail();
  }
  return Object.freeze(choices);
}

function readQuarantineRow(
  value: unknown,
  query: LoadLinkedInReplyQuarantinesQuery,
): LinkedInReplyQuarantine {
  const row = readRecord(value, quarantineRowKeys);
  const choices = readQuarantineChoices(row.candidates);
  const companyId = readUuid(row.companyId);
  const roleId = readUuid(row.roleId);
  if (
    (query.companyId !== null && companyId !== query.companyId) ||
    (query.roleId !== null && roleId !== query.roleId)
  ) {
    fail();
  }
  return Object.freeze({
    candidateName: readNullableString(row.candidateName),
    choices,
    companyId,
    companyName: readString(row.companyName),
    contentAvailable: readBoolean(row.contentAvailable),
    observationId: readUuid(row.observationId),
    occurredAt: readTimestampText(row.occurredAt),
    reasonCode: readMember(row.reasonCode, linkedInReplyQuarantineReasons),
    reducedAt: readTimestampText(row.reducedAt),
    roleId,
    roleTitle: readString(row.roleTitle),
    version: readQuarantineVersion(row.version),
  });
}

function mapQuarantines(
  value: unknown,
  query: LoadLinkedInReplyQuarantinesQuery,
): LoadLinkedInReplyQuarantinesResult {
  const document = readQuarantineDocument(value);
  if (document.outcome !== "loaded") {
    readRecord(document, ["outcome"]);
    return Object.freeze({
      outcome: readMember(document.outcome, [
        "actor_forbidden",
        "invalid_request",
      ] as const),
    });
  }
  readRecord(document, ["outcome", "rows", "truncated"]);
  if (!Array.isArray(document.rows) || document.rows.length > query.limit) {
    fail();
  }
  const rows = document.rows.map((row) => readQuarantineRow(row, query));
  if (new Set(rows.map((row) => row.observationId)).size !== rows.length) {
    fail();
  }
  return Object.freeze({
    outcome: "loaded",
    rows: Object.freeze(rows),
    truncated: readBoolean(document.truncated),
  });
}

function mapQuarantineDetail(
  value: unknown,
  observationId: string,
): LoadLinkedInReplyQuarantineDetailResult {
  const document = readQuarantineDocument(value);
  if (document.outcome !== "loaded") {
    readRecord(document, ["outcome"]);
    return Object.freeze({
      outcome: readMember(document.outcome, [
        "actor_forbidden",
        "invalid_request",
        "not_found",
      ] as const),
    });
  }
  readRecord(document, [
    "body",
    "candidates",
    "companyId",
    "companyName",
    "contentAvailable",
    "observationId",
    "occurredAt",
    "outcome",
    "reasonCode",
    "roleId",
    "roleTitle",
    "version",
  ]);
  const choices = readQuarantineChoices(document.candidates);
  const body = readNullableString(document.body);
  const contentAvailable = readBoolean(document.contentAvailable);
  if (
    readUuid(document.observationId) !== observationId ||
    (body !== null && (!contentAvailable || body.trim() === ""))
  ) {
    fail();
  }
  return Object.freeze({
    body,
    choices,
    companyId: readUuid(document.companyId),
    companyName: readString(document.companyName),
    contentAvailable,
    observationId,
    occurredAt: readTimestampText(document.occurredAt),
    outcome: "loaded",
    reasonCode: readMember(document.reasonCode, linkedInReplyQuarantineReasons),
    roleId: readUuid(document.roleId),
    roleTitle: readString(document.roleTitle),
    version: readQuarantineVersion(document.version),
  });
}

export function mapTriageThreadDocument(
  value: unknown,
  conversationId: string,
): TriageThreadResult {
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
): TriageInboxReadPort &
  RoleSubmissionsReadPort &
  LinkedInReplyQuarantineReadPort {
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
        return mapTriageThreadDocument(rows, conversationId);
      } catch {
        throw createError();
      }
    },

    async loadLinkedInReplyQuarantines(
      query: LoadLinkedInReplyQuarantinesQuery,
    ) {
      try {
        const actor = readActor(query.actor);
        if (actor === null) {
          return Object.freeze({ outcome: "actor_forbidden" as const });
        }
        const companyId = readNullableFilterId(query.companyId);
        const roleId = readNullableFilterId(query.roleId);
        if (
          companyId === undefined ||
          roleId === undefined ||
          !(triageInboxScopes as readonly string[]).includes(query.scope) ||
          !Number.isSafeInteger(query.limit) ||
          query.limit < 1 ||
          query.limit > linkedInReplyQuarantinePageLimit
        ) {
          return Object.freeze({ outcome: "invalid_request" as const });
        }
        const rows = await execute`
          select private.load_linkedin_reply_quarantines(
            ${actor.actorMemberId}::pg_catalog.uuid,
            ${actor.actorAuthUserId}::pg_catalog.uuid,
            ${query.scope}::pg_catalog.text,
            ${companyId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid,
            ${query.limit}::pg_catalog.int4
          ) as result
        `;
        return mapQuarantines(rows, { ...query, companyId, roleId });
      } catch {
        throw createError();
      }
    },

    async loadLinkedInReplyQuarantineDetail(
      query: LoadLinkedInReplyQuarantineDetailQuery,
    ) {
      try {
        const actor = readActor(query.actor);
        if (actor === null) {
          return Object.freeze({ outcome: "actor_forbidden" as const });
        }
        const observationId = normalizeUuidInput(query.observationId);
        if (observationId === null) {
          return Object.freeze({ outcome: "not_found" as const });
        }
        const rows = await execute`
          select private.load_linkedin_reply_quarantine_detail(
            ${actor.actorMemberId}::pg_catalog.uuid,
            ${actor.actorAuthUserId}::pg_catalog.uuid,
            ${observationId}::pg_catalog.uuid
          ) as result
        `;
        return mapQuarantineDetail(rows, observationId);
      } catch {
        throw createError();
      }
    },

    async loadRoleSubmissionsAwaitingDelivery(
      query: Readonly<{ actor: TriageActor; roleId: string }>,
    ) {
      try {
        const actor = readActor(query.actor);
        if (actor === null) {
          return Object.freeze({ outcome: "actor_forbidden" as const });
        }
        const roleId = normalizeUuidInput(query.roleId);
        if (roleId === null) {
          return Object.freeze({ outcome: "not_found" as const });
        }
        const rows = await execute`
          select private.load_role_submissions_awaiting_delivery(
            ${actor.actorMemberId}::pg_catalog.uuid,
            ${actor.actorAuthUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid
          ) as result
        `;
        return mapAwaitingDelivery(rows);
      } catch {
        throw createError();
      }
    },
  });
}
