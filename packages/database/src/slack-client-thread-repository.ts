import {
  parseLoadSlackThreadContextInput,
  parseLoadSlackThreadContextResult,
  parseLoadSubmissionDecisionCardInput,
  parseLoadSubmissionDecisionCardResult,
  parseRecordSlackThreadMessageInput,
  parseRecordSlackMessageRevisionInput,
  parseSlackThreadWriteResult,
  parseMarkSubmissionDecisionCardUpdatedInput,
  parseMarkSubmissionDecisionCardUpdatedResult,
  parseSlackThreadSweepInput,
  parseListSlackSubmissionThreadsResult,
  parseRaisePendingClientChaseTasksResult,
  type SlackThreadStore,
} from "@provena/application";
import type { SlackChannelQueryExecutor } from "./slack-channel-repository.ts";
import { slackClientRepositoryValues } from "./slack-client-repository-values.ts";

export function createSlackClientThreadRepository(
  execute: SlackChannelQueryExecutor,
  createError: () => Error,
): SlackThreadStore {
  const { checked, call } = slackClientRepositoryValues(createError);
  return {
    async loadSlackThreadContext(input) {
      const p = checked(input, parseLoadSlackThreadContextInput);
      return call(
        () => execute`select private.load_slack_thread_context(
        ${p.providerConnectionId}::uuid, ${p.channelId}::text, ${p.threadTs}::text,
        ${p.actorUserId}::text) as result`,
        parseLoadSlackThreadContextResult,
      );
    },
    async loadSubmissionDecisionCard(input) {
      const p = checked(input, parseLoadSubmissionDecisionCardInput);
      const result = await call(
        () =>
          execute`select private.load_submission_decision_card(${p.submissionId}::uuid) as result`,
        parseLoadSubmissionDecisionCardResult,
      );
      if (result.outcome === "loaded" && result.submissionId !== p.submissionId)
        throw createError();
      return result;
    },
    async recordSlackThreadMessage(input) {
      const p = checked(input, parseRecordSlackThreadMessageInput);
      return call(
        () => execute`select private.record_slack_thread_message(
        ${p.providerConnectionId}::uuid, ${p.channelId}::text, ${p.threadTs}::text,
        ${p.messageTs}::text, ${p.eventId}::text, ${p.actorTeamId}::text, ${p.actorUserId}::text,
        ${p.displayName}::text, ${p.isBot}::boolean, ${p.bodyText}::text,
        ${JSON.stringify(p.attachments)}::jsonb, ${p.occurredAt}::timestamptz,
        ${p.correlationId}::uuid) as result`,
        parseSlackThreadWriteResult,
      );
    },
    async recordSlackMessageRevision(input) {
      const p = checked(input, parseRecordSlackMessageRevisionInput);
      return call(
        () => execute`select private.record_slack_message_revision(
        ${p.providerConnectionId}::uuid, ${p.channelId}::text, ${p.messageTs}::text,
        ${p.eventId}::text, ${p.revisionKind}::text, ${p.bodyText}::text,
        ${JSON.stringify(p.attachments)}::jsonb, ${p.occurredAt}::timestamptz,
        ${p.correlationId}::uuid) as result`,
        parseSlackThreadWriteResult,
      );
    },
    async markSubmissionDecisionCardUpdated(input) {
      const p = checked(input, parseMarkSubmissionDecisionCardUpdatedInput);
      return call(
        () => execute`select private.mark_submission_decision_card_updated(
        ${p.submissionId}::uuid, ${p.decisionId}::uuid, ${p.cardMessageTs}::text,
        ${p.noticeTs}::text, ${p.noticeText}::text, ${p.now}::timestamptz) as result`,
        parseMarkSubmissionDecisionCardUpdatedResult,
      );
    },
    async listSlackSubmissionThreads(input) {
      const p = checked(input, parseSlackThreadSweepInput);
      return call(
        () => execute`select private.list_slack_submission_threads(
        ${p.limit}::integer, ${p.now}::timestamptz) as result`,
        parseListSlackSubmissionThreadsResult,
      );
    },
    async raisePendingClientChaseTasks(input) {
      const p = checked(input, parseSlackThreadSweepInput);
      return call(
        () => execute`select private.raise_pending_client_chase_tasks(
        ${p.now}::timestamptz, ${p.limit}::integer) as result`,
        parseRaisePendingClientChaseTasksResult,
      );
    },
  };
}
