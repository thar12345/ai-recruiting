import {
  readSlackClientDecision,
  readSlackDecisionCorrection,
} from "./slack-client-state.ts";
import * as v from "./slack-client-values.ts";

const actionKeys = [
  "submissionId",
  "actionNonce",
  "channelId",
  "teamId",
  "userId",
] as const;
function readAction(row: Record<string, unknown>) {
  return {
    submissionId: v.uuid(row.submissionId),
    actionNonce: v.uuid(row.actionNonce),
    channelId: v.slackId(row.channelId),
    teamId: v.slackId(row.teamId),
    userId: v.slackId(row.userId),
  };
}
function readAuthorizeSlackActionInput(value: unknown) {
  return Object.freeze(readAction(v.object(value, actionKeys)));
}
export type AuthorizeSlackActionInput = ReturnType<
  typeof readAuthorizeSlackActionInput
>;
export function parseAuthorizeSlackActionInput(value: unknown) {
  return v.parse(value, readAuthorizeSlackActionInput);
}
function readAuthorizeSlackActionResult(value: unknown) {
  const row = v.versioned(value);
  if (row.outcome === "ok") {
    v.object(row, [
      "schemaVersion",
      "outcome",
      "submissionId",
      "candidateName",
      "roleTitle",
      "cplFirstName",
      "roleBrainVersionId",
      "antiPatterns",
      "externalActorId",
    ]);
    const antiPatterns = v.array(
      row.antiPatterns,
      (item) => {
        const reason = v.object(item, ["itemId", "label"]);
        return Object.freeze({
          itemId: v.uuid(reason.itemId),
          label: v.text(reason.label, 4000),
        });
      },
      4,
    );
    if (
      new Set(antiPatterns.map((item) => item.itemId)).size !==
      antiPatterns.length
    )
      return v.reject();
    return Object.freeze({
      schemaVersion: 1 as const,
      outcome: "ok" as const,
      submissionId: v.uuid(row.submissionId),
      candidateName: v.text(row.candidateName),
      roleTitle: v.text(row.roleTitle),
      cplFirstName: v.nullable(row.cplFirstName, v.text),
      roleBrainVersionId: v.uuid(row.roleBrainVersionId),
      antiPatterns,
      externalActorId: v.uuid(row.externalActorId),
    });
  }
  if (row.outcome === "not_pending") {
    v.object(row, ["schemaVersion", "outcome", "candidateName", "decision"]);
    return Object.freeze({
      schemaVersion: 1 as const,
      outcome: "not_pending" as const,
      candidateName: v.text(row.candidateName),
      decision: v.nullable(row.decision, readSlackClientDecision),
    });
  }
  if (row.outcome === "withdrawn") {
    v.object(row, ["schemaVersion", "outcome", "candidateName"]);
    return Object.freeze({
      schemaVersion: 1 as const,
      outcome: "withdrawn" as const,
      candidateName: v.text(row.candidateName),
    });
  }
  if (row.outcome === "provena_member") {
    v.object(row, ["schemaVersion", "outcome", "companyName"]);
    return Object.freeze({
      schemaVersion: 1 as const,
      outcome: "provena_member" as const,
      companyName: v.text(row.companyName),
    });
  }
  return v.refusal(value, ["channel_mismatch", "stale_reference"] as const);
}
export type AuthorizeSlackActionResult = ReturnType<
  typeof readAuthorizeSlackActionResult
>;
export function parseAuthorizeSlackActionResult(value: unknown) {
  return v.parse(value, readAuthorizeSlackActionResult);
}
function readRecordSubmissionDecisionInput(value: unknown) {
  const row = v.object(value, [
    ...actionKeys,
    "triggerId",
    "displayName",
    "decision",
    "reasonCodes",
    "noteText",
    "correlationId",
  ]);
  return Object.freeze({
    ...readAction(row),
    triggerId: v.text(row.triggerId, 200),
    displayName: v.nullable(row.displayName, (item) => v.text(item, 255)),
    decision: v.oneOf(row.decision, ["approve", "pass"] as const),
    reasonCodes: v.array(row.reasonCodes, (item) => v.text(item, 100), 10),
    noteText: v.nullable(row.noteText, (item) => v.text(item, 4000, true)),
    correlationId: v.uuid(row.correlationId),
  });
}
export type RecordSubmissionDecisionInput = ReturnType<
  typeof readRecordSubmissionDecisionInput
>;
export function parseRecordSubmissionDecisionInput(value: unknown) {
  return v.parse(value, readRecordSubmissionDecisionInput);
}
function readRecordSubmissionDecisionResult(value: unknown) {
  const row = v.versioned(value);
  if (
    row.outcome === "recorded" ||
    row.outcome === "replayed" ||
    row.outcome === "already_decided"
  ) {
    v.object(row, [
      "schemaVersion",
      "outcome",
      "decision",
      "feedbackEventId",
      "suppressionId",
      "outboxEventId",
    ]);
    return Object.freeze({
      schemaVersion: 1 as const,
      outcome: row.outcome,
      decision: readSlackClientDecision(row.decision),
      feedbackEventId: v.nullable(row.feedbackEventId, v.uuid),
      suppressionId: v.nullable(row.suppressionId, v.uuid),
      outboxEventId: v.nullable(row.outboxEventId, v.uuid),
    });
  }
  return v.refusal(value, [
    "not_pending",
    "withdrawn",
    "provena_member",
    "channel_mismatch",
    "stale_reference",
    "empty_pass",
    "invalid_reason",
    "idempotency_conflict",
  ] as const);
}
export type RecordSubmissionDecisionResult = ReturnType<
  typeof readRecordSubmissionDecisionResult
>;
export function parseRecordSubmissionDecisionResult(value: unknown) {
  return v.parse(value, readRecordSubmissionDecisionResult);
}
/** Called only after the HTTP signature and opaque action reference verify. */
export interface SlackDecisionIngressPort {
  authorizeSlackAction(
    input: AuthorizeSlackActionInput,
  ): Promise<AuthorizeSlackActionResult>;
  recordSubmissionDecision(
    input: RecordSubmissionDecisionInput,
  ): Promise<RecordSubmissionDecisionResult>;
}
function readRecordSubmissionDecisionCorrectionInput(value: unknown) {
  const row = v.object(value, [
    ...v.actorKeys,
    "submissionId",
    "decision",
    "noteText",
    "expectedLockVersion",
    "idempotencyKey",
    "correlationId",
  ]);
  return Object.freeze({
    ...v.actor(row),
    submissionId: v.uuid(row.submissionId),
    decision: v.oneOf(row.decision, ["approve", "pass"] as const),
    noteText: v.text(row.noteText, 4000, true),
    expectedLockVersion: v.natural(row.expectedLockVersion),
    idempotencyKey: v.uuid(row.idempotencyKey),
    correlationId: v.uuid(row.correlationId),
  });
}
export type RecordSubmissionDecisionCorrectionInput = ReturnType<
  typeof readRecordSubmissionDecisionCorrectionInput
>;
export function parseRecordSubmissionDecisionCorrectionInput(value: unknown) {
  return v.parse(value, readRecordSubmissionDecisionCorrectionInput);
}
function readRecordSubmissionDecisionCorrectionResult(value: unknown) {
  const row = v.versioned(value);
  if (row.outcome === "recorded" || row.outcome === "replayed") {
    v.object(row, ["schemaVersion", "outcome", "correction", "lockVersion"]);
    return Object.freeze({
      schemaVersion: 1 as const,
      outcome: row.outcome,
      correction: readSlackDecisionCorrection(row.correction),
      lockVersion: v.natural(row.lockVersion),
    });
  }
  if (row.outcome === "conflict") {
    v.object(row, ["schemaVersion", "outcome", "lockVersion"]);
    return Object.freeze({
      schemaVersion: 1 as const,
      outcome: "conflict" as const,
      lockVersion: v.natural(row.lockVersion),
    });
  }
  return v.refusal(value, [
    "actor_forbidden",
    "not_found",
    "not_decided",
    "note_required",
    "idempotency_conflict",
    "correction_not_supported",
  ] as const);
}
export type RecordSubmissionDecisionCorrectionResult = ReturnType<
  typeof readRecordSubmissionDecisionCorrectionResult
>;
export function parseRecordSubmissionDecisionCorrectionResult(value: unknown) {
  return v.parse(value, readRecordSubmissionDecisionCorrectionResult);
}
export interface SlackDecisionCorrectionPort {
  recordSubmissionDecisionCorrection(
    input: RecordSubmissionDecisionCorrectionInput,
  ): Promise<RecordSubmissionDecisionCorrectionResult>;
}
