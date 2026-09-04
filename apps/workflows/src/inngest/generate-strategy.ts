import { randomUUID } from "node:crypto";

import { eventType, type Inngest } from "inngest";

import {
  runStrategyGeneration,
  type StrategyGenerationStore,
  type StrategyGenerator,
} from "@provena/application";
import { strategyGenerationRequestedEnvelopeSchema } from "@provena/contracts";

export const strategyGenerationRequestedEvent = eventType(
  "provena/strategy.generate.requested.v1",
  { schema: strategyGenerationRequestedEnvelopeSchema, version: "1" },
);

export interface GenerateStrategyDependencies {
  readonly claimToken: () => string;
}

const productionDependencies: GenerateStrategyDependencies = Object.freeze({
  claimToken: randomUUID,
});

export type StrategyGenerationFailureCommand = Readonly<{
  correlationId: string;
  jobId: string;
  outboxEventId: string;
  workflowRunId: string;
}>;

/**
 * Parse the failed main run, whose ID is retained when the derived handler is
 * rerun. The derived handler's own context run ID must never replace this ID.
 */
export function parseStrategyGenerationFailureCommand(
  input: Readonly<{
    failedMainWorkflowRunId: string;
    payload: unknown;
  }>,
): StrategyGenerationFailureCommand | null {
  const original = strategyGenerationRequestedEnvelopeSchema.safeParse(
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
  return Object.freeze({
    jobId,
    outcome,
    versionId: null,
  });
}

/** Strategy-only generator registered by the workflows composition root. */
export function createGenerateStrategy(
  inngest: Inngest,
  database: StrategyGenerationStore,
  generator: StrategyGenerator,
  dependencies: GenerateStrategyDependencies = productionDependencies,
) {
  return inngest.createFunction(
    {
      concurrency: [{ limit: 4 }, { key: "event.data.roleId", limit: 1 }],
      id: "generate-strategy-v1",
      name: "Generate grounded sourcing Strategy",
      onFailure: async ({ event, step }) => {
        const command = parseStrategyGenerationFailureCommand({
          failedMainWorkflowRunId: event.data.run_id,
          payload: event.data.event.data,
        });
        if (command === null) {
          return Object.freeze({ outcome: "not_eligible" as const });
        }
        return step.run("dead-letter-strategy-generation", async () => {
          try {
            return await database.deadLetterStrategyGeneration(command);
          } catch {
            throw new Error("strategy_generation_dead_letter_failed");
          }
        });
      },
      retries: 5,
      triggers: [strategyGenerationRequestedEvent],
    },
    async ({ event, runId, step }) => {
      const registered = await step.run(
        "register-strategy-workflow-run",
        async () => {
          try {
            return await database.registerStrategyWorkflowRun({
              correlationId: event.data.correlationId,
              jobId: event.data.recordId,
              outboxEventId: event.data.outboxEventId,
              workflowRunId: runId,
            });
          } catch {
            // Inngest persists step errors. Database/driver detail stays inside
            // the step and only this controlled code crosses the boundary.
            throw new Error("strategy_generation_registration_failed");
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

      return step.run("generate-and-persist-strategy", async () => {
        let result: Awaited<ReturnType<typeof runStrategyGeneration>>;
        try {
          result = await runStrategyGeneration(database, generator, {
            claimToken: dependencies.claimToken(),
            companyId: event.data.companyId,
            correlationId: event.data.correlationId,
            jobId: event.data.recordId,
            outboxEventId: event.data.outboxEventId,
            roleId: event.data.roleId,
            workflowRunId: runId,
          });
        } catch {
          throw new Error("strategy_generation_execution_failed");
        }
        if (
          result.outcome === "retryable_failure" ||
          result.outcome === "busy"
        ) {
          throw new Error("strategy_generation_retryable");
        }
        return result;
      });
    },
  );
}
