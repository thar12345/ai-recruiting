import {
  updateSubmissionCard,
  updateSubmissionDecisionCard,
  type SlackDecisionCardPorts,
  type SlackSubmissionPorts,
} from "@provena/application";
import {
  submissionCardUpdateRequestedEnvelopeSchema,
  submissionCardUpdateRequestedEventName,
} from "@provena/contracts";
import { NonRetriableError, RetryAfterError, type Inngest } from "inngest";

export function createUpdateSubmissionCard(
  inngest: Inngest,
  ports: SlackSubmissionPorts,
  decisionPorts?: SlackDecisionCardPorts,
) {
  return inngest.createFunction(
    {
      id: "update-submission-card-v1",
      name: "Update submission card",
      retries: 5,
      concurrency: [{ limit: 4 }, { key: "event.data.recordId", limit: 1 }],
      triggers: [{ event: submissionCardUpdateRequestedEventName }],
    },
    async ({ event, step }) => {
      const parsed = submissionCardUpdateRequestedEnvelopeSchema.safeParse(
        event.data,
      );
      if (!parsed.success)
        throw new NonRetriableError("submission_update_event_invalid");
      if (parsed.data.reason !== "withdrawn" && decisionPorts === undefined)
        throw new NonRetriableError("submission_decision_not_enabled");
      return step.run("update-submission-card", async () => {
        let outcome;
        try {
          outcome =
            parsed.data.reason === "withdrawn" || decisionPorts === undefined
              ? await updateSubmissionCard(ports, parsed.data.recordId)
              : await updateSubmissionDecisionCard(
                  decisionPorts,
                  parsed.data.recordId,
                );
        } catch {
          throw new Error("submission_update_failed");
        }
        if (outcome.outcome === "retry")
          throw new RetryAfterError(
            `submission_update_retry:${outcome.reasonCode}`,
            `${Math.max(60, outcome.retryAfterSeconds ?? 0)}s`,
          );
        return outcome;
      });
    },
  );
}
