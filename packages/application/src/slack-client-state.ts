import { parsePassReasonCode } from "@provena/domain";
import { parseSubmissionDeliveryStatus } from "./slack-submission-web.ts";
import * as v from "./slack-client-values.ts";

export function readSlackClientDecision(value: unknown) {
  const row = v.object(value, [
    "id",
    "decision",
    "externalActorId",
    "actorName",
    "workspaceId",
    "occurredAt",
    "note",
    "reasonCodes",
    "reasonLabels",
    "roleBrainVersionId",
  ]);
  const decision = v.oneOf(row.decision, ["approve", "pass"] as const);
  const reasonCodes = v.array(
    row.reasonCodes,
    (item) => {
      const code = v.text(item, 100);
      return parsePassReasonCode(code) === null ? v.reject() : code;
    },
    10,
  );
  const reasonLabels = v.array(
    row.reasonLabels,
    (item) => v.text(item, 4000),
    10,
  );
  const note = v.nullable(row.note, (item) => v.text(item, 4000, true));
  if (
    reasonCodes.length !== reasonLabels.length ||
    new Set(reasonCodes).size !== reasonCodes.length ||
    (decision === "approve" && reasonCodes.length !== 0) ||
    (decision === "pass" &&
      reasonCodes.length === 0 &&
      (note?.trim().length ?? 0) === 0)
  )
    return v.reject();
  return Object.freeze({
    id: v.uuid(row.id),
    decision,
    externalActorId: v.uuid(row.externalActorId),
    actorName: v.nullable(row.actorName, v.text),
    workspaceId: v.slackId(row.workspaceId),
    occurredAt: v.timestamp(row.occurredAt),
    note,
    reasonCodes,
    reasonLabels,
    roleBrainVersionId: v.uuid(row.roleBrainVersionId),
  });
}
export type SlackClientDecision = ReturnType<typeof readSlackClientDecision>;
export function parseSlackClientDecision(
  value: unknown,
): SlackClientDecision | null {
  return v.parse(value, readSlackClientDecision);
}
export function readSlackDecisionCorrection(value: unknown) {
  const row = v.object(value, [
    "id",
    "decision",
    "memberId",
    "memberName",
    "note",
    "occurredAt",
  ]);
  return Object.freeze({
    id: v.uuid(row.id),
    decision: v.oneOf(row.decision, ["approve", "pass"] as const),
    memberId: v.uuid(row.memberId),
    memberName: v.nullable(row.memberName, v.text),
    note: v.text(row.note, 4000),
    occurredAt: v.timestamp(row.occurredAt),
  });
}
export type SlackDecisionCorrection = ReturnType<
  typeof readSlackDecisionCorrection
>;
export function parseSlackDecisionCorrection(
  value: unknown,
): SlackDecisionCorrection | null {
  return v.parse(value, readSlackDecisionCorrection);
}
export function readSlackThreadAttachment(value: unknown) {
  const row = v.object(value, ["name", "mediaType", "url"]);
  return Object.freeze({
    name: v.text(row.name, 255),
    mediaType: v.nullable(row.mediaType, (item) => v.text(item, 100)),
    url: v.httpsUrl(row.url),
  });
}
export type SlackThreadAttachment = ReturnType<
  typeof readSlackThreadAttachment
>;
export function readSlackClientThreadMessage(value: unknown) {
  const row = v.object(value, [
    "id",
    "externalMessageId",
    "actorName",
    "workspaceId",
    "isBot",
    "bodyText",
    "attachments",
    "occurredAt",
    "editedAt",
    "deletedAt",
  ]);
  return Object.freeze({
    id: v.uuid(row.id),
    externalMessageId: v.slackTs(row.externalMessageId),
    actorName: v.nullable(row.actorName, v.text),
    workspaceId: v.nullable(row.workspaceId, v.slackId),
    isBot: v.boolean(row.isBot),
    bodyText: v.text(row.bodyText, 40000, true),
    attachments: v.array(row.attachments, readSlackThreadAttachment, 20),
    occurredAt: v.timestamp(row.occurredAt),
    editedAt: v.nullable(row.editedAt, v.timestamp),
    deletedAt: v.nullable(row.deletedAt, v.timestamp),
  });
}
export type SlackClientThreadMessage = ReturnType<
  typeof readSlackClientThreadMessage
>;
export function readSubmissionClientState(value: unknown) {
  const row = v.object(value, [
    "submissionId",
    "candidacyId",
    "conversationId",
    "roleId",
    "companyId",
    "companyName",
    "candidateName",
    "roleTitle",
    "status",
    "lockVersion",
    "postedAt",
    "decidedAt",
    "cardUrl",
    "roleBrainVersionId",
    "decision",
    "correction",
    "messages",
    "messagesTruncated",
  ]);
  const status = parseSubmissionDeliveryStatus(row.status);
  if (status === null) return v.reject();
  const messages = v.array(row.messages, readSlackClientThreadMessage, 200);
  if (new Set(messages.map((message) => message.id)).size !== messages.length)
    return v.reject();
  return Object.freeze({
    submissionId: v.uuid(row.submissionId),
    candidacyId: v.uuid(row.candidacyId),
    conversationId: v.nullable(row.conversationId, v.uuid),
    roleId: v.uuid(row.roleId),
    companyId: v.uuid(row.companyId),
    companyName: v.text(row.companyName),
    candidateName: v.text(row.candidateName),
    roleTitle: v.text(row.roleTitle),
    status,
    lockVersion: v.natural(row.lockVersion),
    postedAt: v.nullable(row.postedAt, v.timestamp),
    decidedAt: v.nullable(row.decidedAt, v.timestamp),
    cardUrl: v.nullable(row.cardUrl, v.cardUrl),
    roleBrainVersionId: v.uuid(row.roleBrainVersionId),
    decision: v.nullable(row.decision, readSlackClientDecision),
    correction: v.nullable(row.correction, readSlackDecisionCorrection),
    messages,
    messagesTruncated: v.boolean(row.messagesTruncated),
  });
}
export type SubmissionClientState = ReturnType<
  typeof readSubmissionClientState
>;
export function parseSubmissionClientState(
  value: unknown,
): SubmissionClientState | null {
  return v.parse(value, readSubmissionClientState);
}
function readLoadSubmissionClientStateInput(value: unknown) {
  const row = v.object(value, [...v.actorKeys, "submissionId"]);
  return Object.freeze({
    ...v.actor(row),
    submissionId: v.uuid(row.submissionId),
  });
}
export type LoadSubmissionClientStateInput = ReturnType<
  typeof readLoadSubmissionClientStateInput
>;
export function parseLoadSubmissionClientStateInput(value: unknown) {
  return v.parse(value, readLoadSubmissionClientStateInput);
}
function readLoadSubmissionClientStateResult(value: unknown) {
  const row = v.versioned(value);
  if (row.outcome !== "loaded")
    return v.refusal(value, ["actor_forbidden", "not_found"] as const);
  v.object(row, ["schemaVersion", "outcome", "state"]);
  return Object.freeze({
    schemaVersion: 1 as const,
    outcome: "loaded" as const,
    state: readSubmissionClientState(row.state),
  });
}
export type LoadSubmissionClientStateResult = ReturnType<
  typeof readLoadSubmissionClientStateResult
>;
export function parseLoadSubmissionClientStateResult(value: unknown) {
  return v.parse(value, readLoadSubmissionClientStateResult);
}
function readLoadRoleSubmissionsInput(value: unknown) {
  const row = v.object(value, [...v.actorKeys, "roleId", "limit"]);
  return Object.freeze({
    ...v.actor(row),
    roleId: v.uuid(row.roleId),
    limit: v.limit(row.limit),
  });
}
export type LoadRoleSubmissionsInput = ReturnType<
  typeof readLoadRoleSubmissionsInput
>;
export function parseLoadRoleSubmissionsInput(value: unknown) {
  return v.parse(value, readLoadRoleSubmissionsInput);
}
function readLoadRoleSubmissionsResult(value: unknown) {
  const row = v.versioned(value);
  if (row.outcome !== "loaded")
    return v.refusal(value, ["actor_forbidden", "not_found"] as const);
  v.object(row, [
    "schemaVersion",
    "outcome",
    "generatedAt",
    "rows",
    "truncated",
    "pendingCount",
    "oldestPendingBusinessDays",
  ]);
  return Object.freeze({
    schemaVersion: 1 as const,
    outcome: "loaded" as const,
    generatedAt: v.timestamp(row.generatedAt),
    rows: v.array(row.rows, readSubmissionClientState, 100),
    truncated: v.boolean(row.truncated),
    pendingCount: v.natural(row.pendingCount),
    oldestPendingBusinessDays: v.nullable(
      row.oldestPendingBusinessDays,
      v.natural,
    ),
  });
}
export type LoadRoleSubmissionsResult = ReturnType<
  typeof readLoadRoleSubmissionsResult
>;
export function parseLoadRoleSubmissionsResult(value: unknown) {
  return v.parse(value, readLoadRoleSubmissionsResult);
}
export interface SlackClientStateReadPort {
  loadSubmissionClientState(
    input: LoadSubmissionClientStateInput,
  ): Promise<LoadSubmissionClientStateResult>;
  loadRoleSubmissions(
    input: LoadRoleSubmissionsInput,
  ): Promise<LoadRoleSubmissionsResult>;
}
