import {
  parseLoadSubmissionClientStateInput,
  parseLoadSubmissionClientStateResult,
  parseLoadRoleSubmissionsInput,
  parseLoadRoleSubmissionsResult,
  parseLoadTriageThreadWithClientStateInput,
  parseTriageThreadWithClientStateResult,
  type SlackClientStateReadPort,
  type TriageClientStateReadPort,
} from "@provena/application";
import type { SlackChannelQueryExecutor } from "./slack-channel-repository.ts";
import { slackClientRepositoryValues } from "./slack-client-repository-values.ts";
import { mapTriageThreadDocument } from "./triage-read-repository.ts";

export function createSlackClientReadRepository(
  execute: SlackChannelQueryExecutor,
  createError: () => Error,
): SlackClientStateReadPort & TriageClientStateReadPort {
  const { checked, call, fail } = slackClientRepositoryValues(createError);
  return {
    async loadSubmissionClientState(input) {
      const p = checked(input, parseLoadSubmissionClientStateInput);
      const result = await call(
        () => execute`select private.load_submission_client_state(
        ${p.actorMemberId}::uuid, ${p.actorAuthUserId}::uuid, ${p.submissionId}::uuid) as result`,
        parseLoadSubmissionClientStateResult,
      );
      return result.outcome === "loaded" &&
        result.state.submissionId !== p.submissionId
        ? fail()
        : result;
    },
    async loadRoleSubmissions(input) {
      const p = checked(input, parseLoadRoleSubmissionsInput);
      const result = await call(
        () => execute`select private.load_role_submissions(
        ${p.actorMemberId}::uuid, ${p.actorAuthUserId}::uuid, ${p.roleId}::uuid,
        ${p.limit}::integer) as result`,
        parseLoadRoleSubmissionsResult,
      );
      return result.outcome === "loaded" &&
        result.rows.some((row) => row.roleId !== p.roleId)
        ? fail()
        : result;
    },
    async loadTriageThreadWithClientState(input) {
      const p = checked(input, parseLoadTriageThreadWithClientStateInput);
      return call(
        () => execute`select private.load_triage_thread_with_client_state(
        ${p.actorMemberId}::uuid, ${p.actorAuthUserId}::uuid, ${p.conversationId}::uuid) as result`,
        (value) =>
          parseTriageThreadWithClientStateResult(value, (triage) => {
            try {
              return mapTriageThreadDocument(
                [{ result: triage }],
                p.conversationId,
              );
            } catch {
              return null;
            }
          }),
      );
    },
  };
}
