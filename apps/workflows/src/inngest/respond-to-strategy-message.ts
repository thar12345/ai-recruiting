import { randomUUID } from "node:crypto";

import { eventType, type Inngest } from "inngest";

import {
  runStrategyAgent,
  type StrategyAgent,
  type StrategyAgentStore,
} from "@provena/application";
import { strategyAgentRequestedEnvelopeSchema } from "@provena/contracts";

export const strategyAgentRequestedEvent = eventType(
  "provena/strategy-agent.respond.requested.v1",
  { schema: strategyAgentRequestedEnvelopeSchema, version: "1" },
);

export interface RespondToStrategyMessageDependencies {
  readonly claimToken: () => string;
}

const productionDependencies: RespondToStrategyMessageDependencies =
  Object.freeze({ claimToken: randomUUID });

export type StrategyAgentFailureCommand = Readonly<{
  correlationId: string;
  jobId: string;
  outboxEventId: string;
  workflowRunId: string;
}>;

/** Preserve the failed main run ID retained by the SDK-derived handler. */
export function parseStrategyAgentFailureCommand(
  input: Readonly<{
    failedMainWorkflowRunId: string;
    payload: unknown;
  }>,
): StrategyAgentFailureCommand | null {
  const original = strategyAgentRequestedEnvelopeSchema.safeParse(
    input.payload,
  );
  if (!original.success) return null;
  return Object.freeze({
    correlationId: original.data.correlationId,
    jobId: original.data.recordId,
    outboxEventId: original.data.outboxEventId,
    workflowRunId: input.failedMainWorkflowRunId,
  });
}

function inactiveResult(
  jobId: string,
  outcome: "already_terminal" | "not_found",
) {
  return Object.freeze({ jobId, outcome });
}

/** Confirmation-only Strategy agent registered by the workflows composition root. */
export function createRespondToStrategyMessage(
  inngest: Inngest,
  database: StrategyAgentStore,
  agent: StrategyAgent,
  dependencies: RespondToStrategyMessageDependencies = productionDependencies,
) {
  return inngest.createFunction(
    {
      concurrency: [{ limit: 10 }, { key: "event.data.roleId", limit: 1 }],
      id: "respond-to-strategy-message-v1",
      name: "Respond to a grounded Strategy message",
      onFailure: async ({ event, step }) => {
        const command = parseStrategyAgentFailureCommand({
          failedMainWorkflowRunId: event.data.run_id,
          payload: event.data.event.data,
        });
        if (command === null) {
          return Object.freeze({ outcome: "not_eligible" as const });
        }
        return step.run("dead-letter-strategy-agent-turn", async () => {
          try {
            return await database.deadLetterStrategyAgentTurn(command);
          } catch {
            throw new Error("strategy_agent_dead_letter_failed");
          }
        });
      },
      retries: 5,
      triggers: [strategyAgentRequestedEvent],
    },
    async ({ event, runId, step }) => {
      const registered = await step.run(
        "register-strategy-agent-workflow-run",
        async () => {
          try {
            return await database.registerStrategyWorkflowRun({
              correlationId: event.data.correlationId,
              jobId: event.data.recordId,
              outboxEventId: event.data.outboxEventId,
              workflowRunId: runId,
            });
          } catch {
            throw new Error("strategy_agent_registration_failed");
          }
        },
      );
      if (
        registered.outcome !== "registered" &&
        registered.outcome !== "replayed"
      ) {
        return inactiveResult(
          event.data.recordId,
          registered.outcome === "not_found" ? "not_found" : "already_terminal",
        );
      }

      return step.run("respond-and-persist-strategy-message", async () => {
        let result: Awaited<ReturnType<typeof runStrategyAgent>>;
        try {
          result = await runStrategyAgent(database, agent, {
            claimToken: dependencies.claimToken(),
            companyId: event.data.companyId,
            correlationId: event.data.correlationId,
            jobId: event.data.recordId,
            outboxEventId: event.data.outboxEventId,
            roleId: event.data.roleId,
            workflowRunId: runId,
          });
        } catch {
          throw new Error("strategy_agent_execution_failed");
        }
        if (
          result.outcome === "retryable_failure" ||
          result.outcome === "busy"
        ) {
          throw new Error("strategy_agent_retryable");
        }
        return result;
      });
    },
  );
}
