import { randomUUID } from "node:crypto";

import type { CalcomInboxStore } from "@provena/application";
import { webhookProcessRequestedEnvelopeSchema } from "@provena/contracts";
import { planWebhookFailure } from "@provena/domain";
import { cron, NonRetriableError, type Inngest } from "inngest";

const processRequestedEventName = "provena/webhook.process.requested.v1";
const workerId = "process-calcom-inbox-v1";
const claimBatchSize = 10;
const claimLeaseSeconds = 120;

/** Eight retries cover a database outage around a batch; each delivery keeps
 * its own bounded failure budget in the inbox. */
export const processCalcomInboxRetries = 8;
export const processCalcomInboxSchedule = "*/1 * * * *";

export type ProcessCalcomInboxSummary = Readonly<{
  kept: number;
  dropped: number;
  ignored: number;
  retried: number;
  deadLettered: number;
  claimLost: number;
}>;

export type ProcessCalcomInboxDependencies = Readonly<{
  claimToken: () => string;
  now: () => Date;
}>;

const productionDependencies: ProcessCalcomInboxDependencies = Object.freeze({
  claimToken: randomUUID,
  now: () => new Date(),
});

export async function processCalcomInboxBatch(
  store: CalcomInboxStore,
  dependencies: ProcessCalcomInboxDependencies,
): Promise<ProcessCalcomInboxSummary> {
  const now = dependencies.now();
  const claimToken = dependencies.claimToken();
  const deliveries = await store.claimCalcomWebhooks({
    batchSize: claimBatchSize,
    claimToken,
    leaseSeconds: claimLeaseSeconds,
    now,
    workerId,
  });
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
      const result = await store.processCalcomWebhook(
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
        { errorCode: "calcom_processor_failed", permanent: false },
        now,
      );
      const recorded = await store.recordCalcomWebhookFailure({
        id: delivery.id,
        claimToken,
        errorCode: "calcom_processor_failed",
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
 * Applies cal.com deliveries from the webhook inbox. It shares
 * `webhook.process.requested.v1` with the Instantly processor and claims only
 * `calcom` rows; the one-minute cron drains anything an event missed. Each
 * delivery is applied, finalized and, unless the booking is a Provena
 * candidate's, redacted in one database transaction. Four runs at most:
 * bookings arrive a few at a time.
 */
export function createProcessCalcomInbox(
  inngest: Inngest,
  store: CalcomInboxStore,
  dependencies: ProcessCalcomInboxDependencies = productionDependencies,
) {
  return inngest.createFunction(
    {
      id: workerId,
      name: "Process cal.com webhook inbox",
      retries: processCalcomInboxRetries,
      concurrency: { limit: 4 },
      triggers: [
        { event: processRequestedEventName },
        cron(processCalcomInboxSchedule),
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
          return await processCalcomInboxBatch(store, dependencies);
        } catch {
          throw new Error("calcom_inbox_batch_failed");
        }
      });
    },
  );
}
