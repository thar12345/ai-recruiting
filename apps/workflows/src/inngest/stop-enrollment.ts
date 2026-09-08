import { randomUUID } from "node:crypto";
import { NonRetriableError, RetryAfterError, type Inngest } from "inngest";

import {
  processEnrollmentControl,
  type EnrollmentControlStore,
  type EnrollmentControlProvider,
} from "@provena/application";
import { enrollmentControlRequestedEnvelopeSchema } from "@provena/contracts";

const stopEvent = "provena/enrollment.stop.requested.v1";
const resumeEvent = "provena/enrollment.resume.requested.v1";

export type StopEnrollmentDatabase = EnrollmentControlStore;

export function createStopEnrollment(
  inngest: Inngest,
  database: StopEnrollmentDatabase,
  provider: EnrollmentControlProvider | null,
  dependencies: Readonly<{ now: () => Date; uuid: () => string }> = {
    now: () => new Date(),
    uuid: randomUUID,
  },
) {
  return inngest.createFunction(
    {
      concurrency: [{ limit: 4 }, { key: "event.data.recordId", limit: 1 }],
      id: "stop-enrollment-v1",
      name: "Stop or resume enrollment",
      retries: 8,
      triggers: [{ event: stopEvent }, { event: resumeEvent }],
    },
    async ({ event, step }) => {
      const parsed = enrollmentControlRequestedEnvelopeSchema.safeParse(
        event.data,
      );
      if (!parsed.success)
        throw new NonRetriableError("enrollment_control_event_invalid");
      const envelope = parsed.data;
      const summary = await step.run("apply-control", async () => {
        const result = await processEnrollmentControl(
          {
            clock: { now: dependencies.now },
            provider,
            store: database,
          },
          {
            claimToken: dependencies.uuid(),
            effectToken: dependencies.uuid(),
            now: dependencies.now(),
            transitionId: envelope.recordId,
            workerId: `stop-enrollment-v1:${envelope.outboxEventId}`,
          },
        );
        if (
          result.outcome === "retry" ||
          result.outcome === "in_flight" ||
          result.outcome === "unavailable"
        ) {
          throw new RetryAfterError(
            `enrollment_control_retry:${result.reasonCode ?? result.outcome}`,
            "60s",
          );
        }
        if (result.outcome === "blocked") {
          throw new NonRetriableError(
            `enrollment_control_blocked:${result.reasonCode ?? "unknown"}`,
          );
        }
        return result;
      });
      return summary;
    },
  );
}
