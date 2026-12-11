import { randomUUID } from "node:crypto";

import type {
  BookingInboxDelivery,
  BookingInboxStore,
} from "@provena/application";
import { webhookProcessRequestedEnvelopeSchema } from "@provena/contracts";
import { planWebhookFailure } from "@provena/domain";
import { cron, NonRetriableError, type Inngest } from "inngest";

const processRequestedEventName = "provena/webhook.process.requested.v1";
const workerId = "process-calcom-inbox-v1";
const claimBatchSize = 10;
const claimLeaseSeconds = 120;
/** The providers whose deliveries reach the webhook inbox. */
const bookingWebhookProviders = Object.freeze(["calcom", "calendly"] as const);

/** Eight retries cover a database outage around a batch; each delivery keeps
 * its own bounded failure budget in the inbox. */
export const processBookingInboxRetries = 8;
export const processBookingInboxSchedule = "*/1 * * * *";

export type ProcessBookingInboxSummary = Readonly<{
  kept: number;
  dropped: number;
  ignored: number;
  retried: number;
  deadLettered: number;
  claimLost: number;
}>;

export type ProcessBookingInboxDependencies = Readonly<{
  claimToken: () => string;
  now: () => Date;
}>;

const productionDependencies: ProcessBookingInboxDependencies = Object.freeze({
  claimToken: randomUUID,
  now: () => new Date(),
});

export async function processBookingInboxBatch(
  store: BookingInboxStore,
  dependencies: ProcessBookingInboxDependencies,
): Promise<ProcessBookingInboxSummary> {
  const now = dependencies.now();
  const claimToken = dependencies.claimToken();
  const deliveries: BookingInboxDelivery[] = [];
  for (const provider of bookingWebhookProviders)
    deliveries.push(
      ...(await store.claimBookingWebhooks({
        provider,
        batchSize: claimBatchSize,
        claimToken,
        leaseSeconds: claimLeaseSeconds,
        now,
        workerId,
      })),
    );
  const summary = {
    kept: 0,
    dropped: 0,
    ignored: 0,
    retried: 0,
    deadLettered: 0,
    claimLost: 0,
  };
  for (const delivery of deliveries) {
    try {
      const result = await store.processBookingWebhook(
        delivery.id,
        claimToken,
        now,
      );
      if (result.outcome === "claim_lost") summary.claimLost += 1;
      else if (result.inboxOutcome === "applied") summary.kept += 1;
      else if (result.inboxOutcome === "unmatched") summary.dropped += 1;
      else summary.ignored += 1;
    } catch {
      const plan = planWebhookFailure(
        Math.max(0, delivery.attemptCount - 1),
        { errorCode: "booking_processor_failed", permanent: false },
        now,
      );
      const recorded = await store.recordBookingWebhookFailure({
        id: delivery.id,
        claimToken,
        errorCode: "booking_processor_failed",
        deadLetter: plan.decision === "dead_letter",
        nextAttemptAt: plan.decision === "retry" ? plan.nextAttemptAt : null,
        now,
      });
      if (recorded === "claim_lost") summary.claimLost += 1;
      else if (plan.decision === "dead_letter") summary.deadLettered += 1;
      else summary.retried += 1;
    }
  }
  return Object.freeze(summary);
}

/**
 * Applies booking deliveries from the webhook inbox, claiming each booking
 * provider's rows in turn. It shares `webhook.process.requested.v1` with the
 * Instantly processor; the one-minute cron drains anything an event missed.
 * The id keeps its cal.com name until the wrappers are dropped. Each
 * delivery is applied, finalized and, unless the booking is a Provena
 * candidate's, redacted in one database transaction. Four runs at most:
 * bookings arrive a few at a time.
 */
export function createProcessBookingInbox(
  inngest: Inngest,
  store: BookingInboxStore,
  dependencies: ProcessBookingInboxDependencies = productionDependencies,
) {
  return inngest.createFunction(
    {
      id: workerId,
      name: "Process booking webhook inbox",
      retries: processBookingInboxRetries,
      concurrency: { limit: 4 },
      triggers: [
        { event: processRequestedEventName },
        cron(processBookingInboxSchedule),
      ],
    },
    async ({ event, step }) => {
      if (event.name === processRequestedEventName) {
        const parsed = webhookProcessRequestedEnvelopeSchema.safeParse(
          event.data,
        );
        if (!parsed.success)
          throw new NonRetriableError("webhook_process_event_invalid");
      }
      return step.run("process-calcom-inbox-batch", async () => {
        try {
          return await processBookingInboxBatch(store, dependencies);
        } catch {
          throw new Error("booking_inbox_batch_failed");
        }
      });
    },
  );
}
