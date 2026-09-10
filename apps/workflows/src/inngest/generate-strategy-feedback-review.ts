import { randomUUID } from "node:crypto";

import { eventType, NonRetriableError, type Inngest } from "inngest";

import {
  generateStrategyFeedbackReview,
  type StrategyFeedbackReviewAgent,
  type StrategyFeedbackReviewWorkerStore,
} from "@provena/application";
import {
  strategyFeedbackReviewGenerateRequestedEnvelopeSchema,
  strategyFeedbackReviewGenerateRequestedEventName,
} from "@provena/contracts";

export const strategyFeedbackReviewGenerateRequestedEvent = eventType(
  strategyFeedbackReviewGenerateRequestedEventName,
  {
    schema: strategyFeedbackReviewGenerateRequestedEnvelopeSchema,
    version: "1",
  },
);

const productionDependencies = Object.freeze({ claimToken: randomUUID });

export function createGenerateStrategyFeedbackReview(
  inngest: Inngest,
  store: StrategyFeedbackReviewWorkerStore,
  agent: StrategyFeedbackReviewAgent,
  dependencies: Readonly<{ claimToken: () => string }> = productionDependencies,
) {
  return inngest.createFunction(
    {
      concurrency: [{ limit: 2 }, { key: "event.data.roleId", limit: 1 }],
      id: "generate-strategy-feedback-review-v1",
      name: "Review a bounded Role feedback corpus",
      onFailure: async ({ event, step }) => {
        const parsed =
          strategyFeedbackReviewGenerateRequestedEnvelopeSchema.safeParse(
            event.data.event.data,
          );
        if (!parsed.success)
          return Object.freeze({ outcome: "not_eligible" as const });
        return step.run("dead-letter-strategy-feedback-review", async () => {
          try {
            return await store.deadLetterStrategyFeedbackReview({
              correlationId: parsed.data.correlationId,
              outboxEventId: parsed.data.outboxEventId,
              reviewId: parsed.data.recordId,
              workflowRunId: event.data.run_id,
            });
          } catch {
            throw new Error("strategy_feedback_review_dead_letter_failed");
          }
        });
      },
      retries: 5,
      triggers: [strategyFeedbackReviewGenerateRequestedEvent],
    },
    async ({ event, runId, step }) => {
      const parsed =
        strategyFeedbackReviewGenerateRequestedEnvelopeSchema.safeParse(
          event.data,
        );
      if (!parsed.success)
        throw new NonRetriableError("strategy_feedback_review_invalid_event");
      return step.run(
        "generate-and-settle-strategy-feedback-review",
        async () => {
          try {
            const result = await generateStrategyFeedbackReview(
              { agent, store },
              {
                correlationId: parsed.data.correlationId,
                outboxEventId: parsed.data.outboxEventId,
                reviewId: parsed.data.recordId,
                workflowRunId: runId,
              },
              dependencies,
            );
            if (result.outcome === "claim_busy")
              throw new Error("strategy_feedback_review_claim_busy");
            return Object.freeze({
              outcome: result.outcome,
              reviewId: parsed.data.recordId,
            });
          } catch {
            throw new Error("strategy_feedback_review_generation_unavailable");
          }
        },
      );
    },
  );
}
