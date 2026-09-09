import { eventType, NonRetriableError, type Inngest } from "inngest";

import {
  executeSourcingEvaluation,
  parseMarkSourcingEvaluationDeliveryFailedResult,
  reconcileSourcingRun,
  type CandidateScorer,
  type SourcingEvaluationDeliveryStore,
  type SourcingEvaluationStore,
  type SourcingRunReconciliationStore,
} from "@provena/application";
import {
  sourcingResultEvaluateRequestedEventName,
  sourcingResultEvaluateRequestedSchema,
  type SourcingResultEvaluateRequested,
} from "@provena/contracts";

export const sourcingResultEvaluateRequestedEvent = eventType(
  sourcingResultEvaluateRequestedEventName,
  { schema: sourcingResultEvaluateRequestedSchema, version: "1" },
);

export type SourcingResultEvaluationStore = SourcingEvaluationStore &
  Pick<
    SourcingEvaluationDeliveryStore,
    "markSourcingEvaluationDeliveryFailed"
  > &
  SourcingRunReconciliationStore;

function target(data: SourcingResultEvaluateRequested) {
  return Object.freeze({
    correlationId: data.correlationId,
    deliveryOrdinal: data.deliveryOrdinal,
    generation: data.generation,
    roleId: data.roleId,
    sourcingRunId: data.sourcingRunId,
    workItemId: data.workItemId,
  });
}

/** Failure handling is generation/ordinal fenced and cannot replace acceptance. */
export async function deadLetterSourcingEvaluation(
  store: Pick<
    SourcingResultEvaluationStore,
    "markSourcingEvaluationDeliveryFailed" | "reconcileSourcingRun"
  >,
  eventData: unknown,
) {
  const parsed = sourcingResultEvaluateRequestedSchema.safeParse(eventData);
  if (!parsed.success) return { outcome: "invalid_event" as const };
  try {
    const result = parseMarkSourcingEvaluationDeliveryFailedResult(
      await store.markSourcingEvaluationDeliveryFailed(target(parsed.data)),
    );
    if (result === null)
      throw new Error("sourcing_evaluation_failure_unavailable");
    const reconciled = await reconcileSourcingRun(store, {
      correlationId: parsed.data.correlationId,
      sourcingRunId: parsed.data.sourcingRunId,
    });
    if (reconciled.outcome === "unavailable")
      throw new Error("sourcing_evaluation_failure_unavailable");
    return result;
  } catch {
    throw new Error("sourcing_evaluation_failure_unavailable");
  }
}

const productionDependencies = Object.freeze({
  claimToken: () => crypto.randomUUID(),
  now: () => new Date(),
});

/** One sensitive operation loads, scores and settles without crossing private data. */
export function createEvaluateSourcingResult(
  inngest: Inngest,
  store: SourcingResultEvaluationStore,
  scorer: CandidateScorer,
  dependencies: Readonly<{
    claimToken: () => string;
    now: () => Date;
  }> = productionDependencies,
) {
  return inngest.createFunction(
    {
      concurrency: [{ limit: 4 }, { key: "event.data.roleId", limit: 2 }],
      id: "evaluate-sourcing-result-v1",
      name: "Evaluate one persisted sourcing result",
      onFailure: async ({ event, step }) =>
        step.run("fail-sourcing-result-evaluation", () =>
          deadLetterSourcingEvaluation(store, event.data.event.data),
        ),
      retries: 5,
      triggers: [sourcingResultEvaluateRequestedEvent],
    },
    async ({ event, step }) => {
      const parsed = sourcingResultEvaluateRequestedSchema.safeParse(
        event.data,
      );
      if (!parsed.success)
        throw new NonRetriableError("sourcing_evaluation_invalid_event");
      const data = parsed.data;
      const result = await step.run(
        "evaluate-and-settle-sourcing-result",
        async () => {
          try {
            const operation = await executeSourcingEvaluation(
              { scorer, store },
              {
                correlationId: data.correlationId,
                expectedDeliveryOrdinal: data.deliveryOrdinal,
                expectedGeneration: data.generation,
                workItemId: data.workItemId,
              },
              dependencies,
            );
            if (operation.outcome === "unavailable")
              throw new Error("sourcing_evaluation_unavailable");
            return Object.freeze({
              ...(operation.evaluationId === undefined
                ? {}
                : { evaluationId: operation.evaluationId }),
              generation: data.generation,
              outcome: operation.outcome,
              sourcingRunId: data.sourcingRunId,
              workItemId: data.workItemId,
            });
          } catch {
            throw new Error("sourcing_evaluation_unavailable");
          }
        },
      );
      const reconciled = await step.run(
        "reconcile-sourcing-run-after-evaluation",
        async () => {
          const state = await reconcileSourcingRun(store, {
            correlationId: data.correlationId,
            sourcingRunId: data.sourcingRunId,
          });
          if (state.outcome === "unavailable")
            throw new Error("sourcing_run_reconciliation_unavailable");
          return state;
        },
      );
      return Object.freeze({
        ...result,
        runState:
          reconciled.outcome === "reconciled"
            ? reconciled.status
            : reconciled.outcome,
      });
    },
  );
}
