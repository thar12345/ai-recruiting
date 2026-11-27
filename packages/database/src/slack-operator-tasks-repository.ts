import {
  parseLoadOperatorTasksInput,
  parseLoadOperatorTasksResult,
  parseOperatorTaskActorInput,
  parseCountOpenOperatorTasksResult,
  parseOperatorTaskCommandInput,
  parseOperatorTaskCommandResult,
  type OperatorTasksPort,
} from "@provena/application";
import type { SlackChannelQueryExecutor } from "./slack-channel-repository.ts";
import { slackClientRepositoryValues } from "./slack-client-repository-values.ts";

export function createSlackOperatorTasksRepository(
  execute: SlackChannelQueryExecutor,
  createError: () => Error,
): OperatorTasksPort {
  const { checked, call, fail } = slackClientRepositoryValues(createError);
  return {
    async loadOperatorTasks(input) {
      const p = checked(input, parseLoadOperatorTasksInput);
      return call(
        () => execute`select private.load_operator_task_page(
        ${p.actorMemberId}::uuid, ${p.actorAuthUserId}::uuid, ${p.limit}::integer) as result`,
        parseLoadOperatorTasksResult,
      );
    },
    async countOpenOperatorTasks(input) {
      const p = checked(input, parseOperatorTaskActorInput);
      return call(
        () => execute`select private.count_open_operator_tasks(
        ${p.actorMemberId}::uuid, ${p.actorAuthUserId}::uuid) as result`,
        parseCountOpenOperatorTasksResult,
      );
    },
    async dismissOperatorTask(input) {
      const p = checked(input, parseOperatorTaskCommandInput);
      const result = await call(
        () => execute`select private.dismiss_operator_task(
        ${p.actorMemberId}::uuid, ${p.actorAuthUserId}::uuid, ${p.taskId}::uuid,
        ${p.idempotencyKey}::uuid, ${p.correlationId}::uuid) as result`,
        parseOperatorTaskCommandResult,
      );
      return "taskId" in result && result.taskId !== p.taskId ? fail() : result;
    },
    async restoreOperatorTask(input) {
      const p = checked(input, parseOperatorTaskCommandInput);
      const result = await call(
        () => execute`select private.restore_operator_task(
        ${p.actorMemberId}::uuid, ${p.actorAuthUserId}::uuid, ${p.taskId}::uuid,
        ${p.idempotencyKey}::uuid, ${p.correlationId}::uuid) as result`,
        parseOperatorTaskCommandResult,
      );
      return "taskId" in result && result.taskId !== p.taskId ? fail() : result;
    },
  };
}
