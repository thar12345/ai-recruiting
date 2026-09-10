import { randomUUID } from "node:crypto";

import { eventType, NonRetriableError, type Inngest } from "inngest";

import {
  generateStrategyExpansion,
  type StrategyExpansionAgent,
  type StrategyExpansionWorkerStore,
} from "@provena/application";
import {
  strategyExpansionGenerateRequestedEnvelopeSchema,
  strategyExpansionGenerateRequestedEventName,
} from "@provena/contracts";

export const strategyExpansionGenerateRequestedEvent = eventType(
  strategyExpansionGenerateRequestedEventName,
  { schema: strategyExpansionGenerateRequestedEnvelopeSchema, version: "1" },
);

const productionDependencies = Object.freeze({
  claimToken: randomUUID,
});

export type StrategyExpansionFailureCommand = Readonly<{
  correlationId: string;
  outboxEventId: string;
  proposalId: string;
  workflowRunId: string;
}>;

export function parseStrategyExpansionFailureCommand(
  input: Readonly<{
    failedMainWorkflowRunId: string;
    payload: unknown;
  }>,
): StrategyExpansionFailureCommand | null {
  const parsed = strategyExpansionGenerateRequestedEnvelopeSchema.safeParse(
    input.payload,
  );
  return parsed.success
    ? Object.freeze({
        correlationId: parsed.data.correlationId,
        outboxEventId: parsed.data.outboxEventId,
        proposalId: parsed.data.recordId,
        workflowRunId: input.failedMainWorkflowRunId,
      })
    : null;
}

/** Reload private inputs, call at most once, validate, and settle in one step. */
export function createGenerateStrategyExpansion(
  inngest: Inngest,
  store: StrategyExpansionWorkerStore,
  agent: StrategyExpansionAgent,
  dependencies: Readonly<{ claimToken: () => string }> = productionDependencies,
) {
  return inngest.createFunction(
    {
      concurrency: [{ limit: 2 }, { key: "event.data.roleId", limit: 1 }],
      id: "generate-strategy-expansion-v1",
      name: "Generate a bounded Strategy expansion proposal",
      onFailure: async ({ event, step }) => {
        const command = parseStrategyExpansionFailureCommand({
          failedMainWorkflowRunId: event.data.run_id,
          payload: event.data.event.data,
        });
        if (command === null)
          return Object.freeze({ outcome: "not_eligible" as const });
        return step.run("dead-letter-strategy-expansion", async () => {
          try {
            return await store.deadLetterStrategyExpansion(command);
          } catch {
            throw new Error("strategy_expansion_dead_letter_failed");
          }
        });
      },
      retries: 5,
      triggers: [strategyExpansionGenerateRequestedEvent],
    },
    async ({ event, runId, step }) => {
      const parsed = strategyExpansionGenerateRequestedEnvelopeSchema.safeParse(
        event.data,
      );
      if (!parsed.success)
        throw new NonRetriableError("strategy_expansion_invalid_event");
      const data = parsed.data;
      return step.run("generate-and-settle-strategy-expansion", async () => {
        try {
          const result = await generateStrategyExpansion(
            { agent, store },
            {
              correlationId: data.correlationId,
              outboxEventId: data.outboxEventId,
              proposalId: data.recordId,
              workflowRunId: runId,
            },
            dependencies,
          );
          if (result.outcome === "claim_busy")
            throw new Error("strategy_expansion_claim_busy");
          return Object.freeze({
            outcome: result.outcome,
            proposalId: data.recordId,
          });
        } catch {
          throw new Error("strategy_expansion_generation_unavailable");
        }
      });
    },
  );
}
