import {
  readSlackClientDecision,
  readSlackThreadAttachment,
} from "./slack-client-state.ts";
import { parseSubmissionDeliveryStatus } from "./slack-submission-web.ts";
import * as v from "./slack-client-values.ts";

function readRecordSlackThreadMessageInput(value: unknown) {
  const row = v.object(value, [
    "providerConnectionId",
    "channelId",
    "threadTs",
    "messageTs",
    "eventId",
    "actorTeamId",
    "actorUserId",
    "displayName",
    "isBot",
    "bodyText",
    "attachments",
    "occurredAt",
    "correlationId",
  ]);
  const isBot = v.boolean(row.isBot),
    actorTeamId = v.nullable(row.actorTeamId, v.slackId),
    actorUserId = v.nullable(row.actorUserId, v.slackId);
  if (!isBot && (actorTeamId === null || actorUserId === null))
    return v.reject();
  return Object.freeze({
    providerConnectionId: v.uuid(row.providerConnectionId),
    channelId: v.slackId(row.channelId),
    threadTs: v.slackTs(row.threadTs),
    messageTs: v.slackTs(row.messageTs),
    eventId: v.text(row.eventId, 255),
    actorTeamId,
    actorUserId,
    displayName: v.nullable(row.displayName, v.text),
    isBot,
    bodyText: v.text(row.bodyText, 40000, true),
    attachments: v.array(row.attachments, readSlackThreadAttachment, 20),
    occurredAt: v.date(row.occurredAt),
    correlationId: v.uuid(row.correlationId),
  });
}
export type RecordSlackThreadMessageInput = ReturnType<
  typeof readRecordSlackThreadMessageInput
>;
export function parseRecordSlackThreadMessageInput(value: unknown) {
  return v.parse(value, readRecordSlackThreadMessageInput);
}
function readRecordSlackMessageRevisionInput(value: unknown) {
  const row = v.object(value, [
    "providerConnectionId",
    "channelId",
    "messageTs",
    "eventId",
    "revisionKind",
    "bodyText",
    "attachments",
    "occurredAt",
    "correlationId",
  ]);
  const revisionKind = v.oneOf(row.revisionKind, [
      "edited",
      "deleted",
    ] as const),
    bodyText = v.nullable(row.bodyText, (item) => v.text(item, 40000, true));
  if (revisionKind === "edited" && bodyText === null) return v.reject();
  return Object.freeze({
    providerConnectionId: v.uuid(row.providerConnectionId),
    channelId: v.slackId(row.channelId),
    messageTs: v.slackTs(row.messageTs),
    eventId: v.text(row.eventId, 255),
    revisionKind,
    bodyText,
    attachments: v.array(row.attachments, readSlackThreadAttachment, 20),
    occurredAt: v.date(row.occurredAt),
    correlationId: v.uuid(row.correlationId),
  });
}
export type RecordSlackMessageRevisionInput = ReturnType<
  typeof readRecordSlackMessageRevisionInput
>;
export function parseRecordSlackMessageRevisionInput(value: unknown) {
  return v.parse(value, readRecordSlackMessageRevisionInput);
}
function readSlackThreadWriteResult(value: unknown) {
  const row = v.versioned(value);
  if (
    row.outcome === "recorded" ||
    row.outcome === "replayed" ||
    row.outcome === "stale"
  ) {
    v.object(row, ["schemaVersion", "outcome", "messageId"]);
    return Object.freeze({
      schemaVersion: 1 as const,
      outcome: row.outcome,
      messageId: v.uuid(row.messageId),
    });
  }
  return v.refusal(value, ["unmatched", "conflict"] as const);
}
export type SlackThreadWriteResult = ReturnType<
  typeof readSlackThreadWriteResult
>;
export function parseSlackThreadWriteResult(value: unknown) {
  return v.parse(value, readSlackThreadWriteResult);
}
function readMarkSubmissionDecisionCardUpdatedInput(value: unknown) {
  const row = v.object(value, [
    "submissionId",
    "decisionId",
    "cardMessageTs",
    "noticeTs",
    "noticeText",
    "now",
  ]);
  return Object.freeze({
    submissionId: v.uuid(row.submissionId),
    decisionId: v.uuid(row.decisionId),
    cardMessageTs: v.slackTs(row.cardMessageTs),
    noticeTs: v.slackTs(row.noticeTs),
    noticeText: v.text(row.noticeText, 4000),
    now: v.date(row.now),
  });
}
export type MarkSubmissionDecisionCardUpdatedInput = ReturnType<
  typeof readMarkSubmissionDecisionCardUpdatedInput
>;
export function parseMarkSubmissionDecisionCardUpdatedInput(value: unknown) {
  return v.parse(value, readMarkSubmissionDecisionCardUpdatedInput);
}
function readMarkSubmissionDecisionCardUpdatedResult(value: unknown) {
  return v.refusal(value, [
    "recorded",
    "replayed",
    "stale",
    "conflict",
    "not_found",
  ] as const);
}
export type MarkSubmissionDecisionCardUpdatedResult = ReturnType<
  typeof readMarkSubmissionDecisionCardUpdatedResult
>;
export function parseMarkSubmissionDecisionCardUpdatedResult(value: unknown) {
  return v.parse(value, readMarkSubmissionDecisionCardUpdatedResult);
}
function readSlackThreadSweepInput(value: unknown) {
  const row = v.object(value, ["limit", "now"]);
  return Object.freeze({ limit: v.limit(row.limit), now: v.date(row.now) });
}
export type SlackThreadSweepInput = ReturnType<
  typeof readSlackThreadSweepInput
>;
export function parseSlackThreadSweepInput(value: unknown) {
  return v.parse(value, readSlackThreadSweepInput);
}
function readListSlackSubmissionThreadsResult(value: unknown) {
  const document = v.versioned(value);
  v.object(document, ["schemaVersion", "rows"]);
  const rows = v.array(
    document.rows,
    (value) => {
      const row = v.object(value, [
        "submissionId",
        "connectionId",
        "channelId",
        "threadTs",
        "status",
        "decision",
        "cardUpdatedAt",
      ]);
      const status = parseSubmissionDeliveryStatus(row.status);
      if (status === null) return v.reject();
      return Object.freeze({
        submissionId: v.uuid(row.submissionId),
        connectionId: v.uuid(row.connectionId),
        channelId: v.slackId(row.channelId),
        threadTs: v.slackTs(row.threadTs),
        status,
        decision: v.nullable(row.decision, readSlackClientDecision),
        cardUpdatedAt: v.nullable(row.cardUpdatedAt, v.timestamp),
      });
    },
    100,
  );
  if (new Set(rows.map((row) => row.submissionId)).size !== rows.length)
    return v.reject();
  return Object.freeze({ schemaVersion: 1 as const, rows });
}
export type ListSlackSubmissionThreadsResult = ReturnType<
  typeof readListSlackSubmissionThreadsResult
>;
export function parseListSlackSubmissionThreadsResult(value: unknown) {
  return v.parse(value, readListSlackSubmissionThreadsResult);
}
function readRaisePendingClientChaseTasksResult(value: unknown) {
  const row = v.versioned(value);
  v.object(row, ["schemaVersion", "raisedCount"]);
  return Object.freeze({
    schemaVersion: 1 as const,
    raisedCount: v.natural(row.raisedCount),
  });
}
export type RaisePendingClientChaseTasksResult = ReturnType<
  typeof readRaisePendingClientChaseTasksResult
>;
export function parseRaisePendingClientChaseTasksResult(value: unknown) {
  return v.parse(value, readRaisePendingClientChaseTasksResult);
}
function readLoadSubmissionDecisionCardInput(value: unknown) {
  const row = v.object(value, ["submissionId"]);
  return Object.freeze({ submissionId: v.uuid(row.submissionId) });
}
export type LoadSubmissionDecisionCardInput = ReturnType<
  typeof readLoadSubmissionDecisionCardInput
>;
export function parseLoadSubmissionDecisionCardInput(value: unknown) {
  return v.parse(value, readLoadSubmissionDecisionCardInput);
}
function readLoadSubmissionDecisionCardResult(value: unknown) {
  const row = v.versioned(value);
  if (row.outcome !== "loaded") return v.refusal(value, ["not_found"] as const);
  v.object(row, [
    "schemaVersion",
    "outcome",
    "submissionId",
    "decision",
    "cardUpdatedAt",
    "noticeTs",
    "deciderUserId",
  ]);
  const cardUpdatedAt = v.nullable(row.cardUpdatedAt, v.timestamp);
  const noticeTs = v.nullable(row.noticeTs, v.slackTs);
  if ((cardUpdatedAt === null) !== (noticeTs === null)) return v.reject();
  return Object.freeze({
    schemaVersion: 1 as const,
    outcome: "loaded" as const,
    submissionId: v.uuid(row.submissionId),
    decision: readSlackClientDecision(row.decision),
    deciderUserId: v.slackId(row.deciderUserId),
    cardUpdatedAt,
    noticeTs,
  });
}
export type LoadSubmissionDecisionCardResult = ReturnType<
  typeof readLoadSubmissionDecisionCardResult
>;
export function parseLoadSubmissionDecisionCardResult(value: unknown) {
  return v.parse(value, readLoadSubmissionDecisionCardResult);
}
function readLoadSlackThreadContextInput(value: unknown) {
  const row = v.object(value, [
    "providerConnectionId",
    "channelId",
    "threadTs",
    "actorUserId",
  ]);
  return Object.freeze({
    providerConnectionId: v.uuid(row.providerConnectionId),
    channelId: v.slackId(row.channelId),
    threadTs: v.slackTs(row.threadTs),
    actorUserId: v.nullable(row.actorUserId, v.slackId),
  });
}
export type LoadSlackThreadContextInput = ReturnType<
  typeof readLoadSlackThreadContextInput
>;
export function parseLoadSlackThreadContextInput(value: unknown) {
  return v.parse(value, readLoadSlackThreadContextInput);
}
function readLoadSlackThreadContextResult(value: unknown) {
  const row = v.versioned(value);
  if (row.outcome !== "matched")
    return v.refusal(value, ["unmatched"] as const);
  v.object(row, [
    "schemaVersion",
    "outcome",
    "submissionId",
    "installationTeamId",
    "botUserId",
    "actor",
  ]);
  return Object.freeze({
    schemaVersion: 1 as const,
    outcome: "matched" as const,
    submissionId: v.uuid(row.submissionId),
    installationTeamId: v.slackId(row.installationTeamId),
    botUserId: v.slackId(row.botUserId),
    actor: v.nullable(row.actor, (value) => {
      const actor = v.object(value, ["teamId", "displayName"]);
      return Object.freeze({
        teamId: v.slackId(actor.teamId),
        displayName: v.nullable(actor.displayName, v.text),
      });
    }),
  });
}
export type LoadSlackThreadContextResult = ReturnType<
  typeof readLoadSlackThreadContextResult
>;
export function parseLoadSlackThreadContextResult(value: unknown) {
  return v.parse(value, readLoadSlackThreadContextResult);
}

/** Sensitive thread content is read or written only inside worker steps. */
export interface SlackThreadStore {
  loadSlackThreadContext(
    input: LoadSlackThreadContextInput,
  ): Promise<LoadSlackThreadContextResult>;
  loadSubmissionDecisionCard(
    input: LoadSubmissionDecisionCardInput,
  ): Promise<LoadSubmissionDecisionCardResult>;
  recordSlackThreadMessage(
    input: RecordSlackThreadMessageInput,
  ): Promise<SlackThreadWriteResult>;
  recordSlackMessageRevision(
    input: RecordSlackMessageRevisionInput,
  ): Promise<SlackThreadWriteResult>;
  markSubmissionDecisionCardUpdated(
    input: MarkSubmissionDecisionCardUpdatedInput,
  ): Promise<MarkSubmissionDecisionCardUpdatedResult>;
  listSlackSubmissionThreads(
    input: SlackThreadSweepInput,
  ): Promise<ListSlackSubmissionThreadsResult>;
  raisePendingClientChaseTasks(
    input: SlackThreadSweepInput,
  ): Promise<RaisePendingClientChaseTasksResult>;
}
