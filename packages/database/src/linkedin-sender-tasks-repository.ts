import {
  parseChangeLinkedInSenderIncidentOwnerCommand,
  parseChangeLinkedInSenderIncidentOwnerResult,
  parseCompanyLinkedInSenderIncidents,
  parseCountOpenLinkedInSenderTasksResult,
  parseDismissLinkedInSenderTaskResult,
  parseLoadLinkedInSenderTasksResult,
  parseLinkedInSenderCompanyScope,
  parseLinkedInSenderRoleScope,
  parseLoadOperatorTasksInput,
  parseOperatorTaskActorInput,
  parseOperatorTaskCommandInput,
  parseRestoreLinkedInSenderTaskResult,
  parseRoleLinkedInSenderIncident,
  type LinkedInSenderTasksPort,
} from "@provena/application";
import type { SlackChannelQueryExecutor } from "./slack-channel-repository.ts";
import { slackClientRepositoryValues } from "./slack-client-repository-values.ts";

/**
 * The LinkedIn sender-incident web doors. Inputs are validated before SQL
 * because the doors raise on malformed identifiers or limits; business
 * refusals come back as outcomes. A success that names a different task,
 * incident, Company or Role than the one asked for is a failure.
 */
export function createLinkedInSenderTasksRepository(
  execute: SlackChannelQueryExecutor,
  createError: () => Error,
): LinkedInSenderTasksPort {
  const { checked, call, fail } = slackClientRepositoryValues(createError);
  return {
    async loadLinkedInSenderTasks(input) {
      const p = checked(input, parseLoadOperatorTasksInput);
      return call(
        () => execute`select private.load_linkedin_sender_tasks(
        ${p.actorMemberId}::uuid, ${p.actorAuthUserId}::uuid, ${p.limit}::integer) as result`,
        parseLoadLinkedInSenderTasksResult,
      );
    },
    async countOpenLinkedInSenderTasks(input) {
      const p = checked(input, parseOperatorTaskActorInput);
      return call(
        () => execute`select private.count_open_linkedin_sender_tasks(
        ${p.actorMemberId}::uuid, ${p.actorAuthUserId}::uuid) as result`,
        parseCountOpenLinkedInSenderTasksResult,
      );
    },
    async dismissLinkedInSenderTask(input) {
      const p = checked(input, parseOperatorTaskCommandInput);
      const result = await call(
        () => execute`select private.dismiss_linkedin_sender_task(
        ${p.actorMemberId}::uuid, ${p.actorAuthUserId}::uuid, ${p.taskId}::uuid,
        ${p.idempotencyKey}::uuid, ${p.correlationId}::uuid) as result`,
        parseDismissLinkedInSenderTaskResult,
      );
      return "taskId" in result && result.taskId !== p.taskId ? fail() : result;
    },
    async restoreLinkedInSenderTask(input) {
      const p = checked(input, parseOperatorTaskCommandInput);
      const result = await call(
        () => execute`select private.restore_linkedin_sender_task(
        ${p.actorMemberId}::uuid, ${p.actorAuthUserId}::uuid, ${p.taskId}::uuid,
        ${p.idempotencyKey}::uuid, ${p.correlationId}::uuid) as result`,
        parseRestoreLinkedInSenderTaskResult,
      );
      return "taskId" in result && result.taskId !== p.taskId ? fail() : result;
    },
    async loadCompanyLinkedInSenderIncidents(actor, command) {
      const a = checked(actor, parseOperatorTaskActorInput);
      const { companyId } = checked(command, parseLinkedInSenderCompanyScope);
      const result = await call(
        () => execute`select private.load_company_linkedin_sender_incidents(
        ${a.actorMemberId}::uuid, ${a.actorAuthUserId}::uuid, ${companyId}::uuid) as result`,
        parseCompanyLinkedInSenderIncidents,
      );
      return result.outcome === "loaded" && result.companyId !== companyId
        ? fail()
        : result;
    },
    async loadRoleLinkedInSenderIncident(actor, command) {
      const a = checked(actor, parseOperatorTaskActorInput);
      const { roleId } = checked(command, parseLinkedInSenderRoleScope);
      const result = await call(
        () => execute`select private.load_role_linkedin_sender_incident(
        ${a.actorMemberId}::uuid, ${a.actorAuthUserId}::uuid, ${roleId}::uuid) as result`,
        parseRoleLinkedInSenderIncident,
      );
      return result.outcome === "loaded" && result.roleId !== roleId
        ? fail()
        : result;
    },
    async changeLinkedInSenderIncidentOwner(actor, command) {
      const a = checked(actor, parseOperatorTaskActorInput);
      const p = checked(command, parseChangeLinkedInSenderIncidentOwnerCommand);
      const result = await call(
        () => execute`select private.change_linkedin_sender_incident_owner(
        ${a.actorMemberId}::uuid, ${a.actorAuthUserId}::uuid, ${p.incidentId}::uuid,
        ${p.targetMemberId}::uuid, ${p.expectedOwnerLockVersion}::bigint,
        ${p.idempotencyKey}::uuid, ${p.correlationId}::uuid) as result`,
        parseChangeLinkedInSenderIncidentOwnerResult,
      );
      return "incidentId" in result && result.incidentId !== p.incidentId
        ? fail()
        : result;
    },
  };
}
