import { randomUUID } from "node:crypto";
import {
  postSubmissionCard,
  type SlackSubmissionPorts,
  type SlackSubmissionResult,
} from "@provena/application";
import {
  submissionDeliveryRequestedEnvelopeSchema,
  submissionDeliveryRequestedEventName,
} from "@provena/contracts";
import {
  cron,
  NonRetriableError,
  RetryAfterError,
  type Inngest,
} from "inngest";

export const postSubmissionCardSchedule = "*/1 * * * *";
// Database delivery attempts stop after five definite refusals; runtime retries also
// cover lease contention, transient persistence and safe effect reconciliation.
export const postSubmissionCardRetries = 5;

/** The cron recovers lost delivery wakes, partial transcripts and withdrawal rewrites. */
export function createPostSubmissionCard(
  inngest: Inngest,
  ports: SlackSubmissionPorts,
) {
  return inngest.createFunction(
    {
      id: "post-submission-card-v1",
      name: "Post submission card",
      retries: postSubmissionCardRetries,
      concurrency: [{ limit: 4 }, { key: "event.data.recordId", limit: 1 }],
      triggers: [
        { event: submissionDeliveryRequestedEventName },
        cron(postSubmissionCardSchedule),
      ],
    },
    async ({ event, step }) => {
      if (event.name === submissionDeliveryRequestedEventName) {
        const parsed = submissionDeliveryRequestedEnvelopeSchema.safeParse(
          event.data,
        );
        if (!parsed.success)
          throw new NonRetriableError("submission_delivery_event_invalid");
        return step.run(
          "deliver-submission",
          async (): Promise<SlackSubmissionResult> => {
            let outcome;
            try {
              outcome = await postSubmissionCard(
                ports,
                parsed.data.recordId,
                parsed.data.correlationId,
              );
            } catch {
              throw new Error("submission_delivery_failed");
            }
            if (outcome.outcome === "retry")
              throw new RetryAfterError(
                `submission_delivery_retry:${outcome.reasonCode}`,
                `${Math.max(60, outcome.retryAfterSeconds ?? 0)}s`,
              );
            return outcome;
          },
        );
      }
      if (!ports.enabled) return { outcome: "held", reasonCode: "gate_off" };
      const ids = await step.run("list-submission-recovery", () =>
        ports.store.listSubmissionDeliveriesToResume(25),
      );
      for (const id of ids) {
        await step.run(`recover-submission-${id}`, async () => {
          try {
            return await postSubmissionCard(ports, id, randomUUID());
          } catch {
            throw new Error("submission_delivery_recovery_failed");
          }
        });
      }
      return { resumed: ids.length };
    },
  );
}
