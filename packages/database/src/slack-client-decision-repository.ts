import {
  parseAuthorizeSlackActionInput,
  parseAuthorizeSlackActionResult,
  parseRecordSubmissionDecisionInput,
  parseRecordSubmissionDecisionResult,
  parseRecordSubmissionDecisionCorrectionInput,
  parseRecordSubmissionDecisionCorrectionResult,
  type SlackDecisionIngressPort,
  type SlackDecisionCorrectionPort,
} from "@provena/application";
import type { SlackChannelQueryExecutor } from "./slack-channel-repository.ts";
import { slackClientRepositoryValues } from "./slack-client-repository-values.ts";

export function createSlackClientDecisionRepository(
  execute: SlackChannelQueryExecutor,
  createError: () => Error,
): SlackDecisionIngressPort & SlackDecisionCorrectionPort {
  const { checked, call, fail } = slackClientRepositoryValues(createError);
  return {
    async authorizeSlackAction(input) {
      const p = checked(input, parseAuthorizeSlackActionInput);
      const result = await call(
        () => execute`select private.authorize_slack_action(
        ${p.submissionId}::uuid, ${p.actionNonce}::uuid, ${p.channelId}::text,
        ${p.teamId}::text, ${p.userId}::text) as result`,
        parseAuthorizeSlackActionResult,
      );
      return result.outcome === "ok" && result.submissionId !== p.submissionId
        ? fail()
        : result;
    },
    async recordSubmissionDecision(input) {
      const p = checked(input, parseRecordSubmissionDecisionInput);
      return call(
        () => execute`select private.record_submission_decision(
        ${p.submissionId}::uuid, ${p.actionNonce}::uuid, ${p.channelId}::text,
        ${p.triggerId}::text, ${p.teamId}::text, ${p.userId}::text, ${p.displayName}::text,
        ${p.decision}::text, ${[...p.reasonCodes]}::text[], ${p.noteText}::text,
        ${p.correlationId}::uuid) as result`,
        parseRecordSubmissionDecisionResult,
      );
    },
    async recordSubmissionDecisionCorrection(input) {
      const p = checked(input, parseRecordSubmissionDecisionCorrectionInput);
      return call(
        () => execute`select private.record_submission_decision_correction(
        ${p.actorMemberId}::uuid, ${p.actorAuthUserId}::uuid, ${p.submissionId}::uuid,
        ${p.decision}::text, ${p.noteText}::text, ${p.expectedLockVersion}::bigint,
        ${p.idempotencyKey}::uuid, ${p.correlationId}::uuid) as result`,
        parseRecordSubmissionDecisionCorrectionResult,
      );
    },
  };
}
