import { createHash, randomUUID } from "node:crypto";

import { cron, eventType, type Inngest } from "inngest";

import {
  dispatchOutboxBatch,
  type OperatorAlertPort,
  type OutboxDispatchPort,
  type OutboxEventPublisherPort,
} from "@provena/application";
import {
  outboxEventEnvelopeSchema,
  type OutboxEventName,
} from "@provena/contracts";

import { workflowsLogger } from "../observability";
import { createOutboxPublisher } from "./outbox-publisher";

export const outboxScanRequestedEvent = eventType(
  "provena/outbox.scan.requested.v1",
  { schema: outboxEventEnvelopeSchema, version: "1" },
);

/**
 * The registered names this dispatcher claims. The database adapter refuses a
 * row outside the list it is given, so widening dispatch is a change here, not
 * in SQL.
 */
const dispatchableOutboxEventTypes = Object.freeze([
  "provena/role-brain.diff.requested.v1",
  "provena/role-brain.generate.requested.v1",
] as const satisfies readonly OutboxEventName[]);

export interface OutboxDispatcherDependencies {
  readonly claimToken: () => string;
  readonly now: () => Date;
  readonly publisher?: OutboxEventPublisherPort;
}

const productionDependencies = Object.freeze({
  claimToken: randomUUID,
  now: () => new Date(),
});

function safeWorkerId(runId: string): string {
  return `inngest:${createHash("sha256").update(runId).digest("hex").slice(0, 32)}`;
}

function summarize(result: Awaited<ReturnType<typeof dispatchOutboxBatch>>) {
  return Object.freeze({
    claimLostCount: result.outcomes.filter(
      ({ outcome }) => outcome === "claim_lost",
    ).length,
    claimedCount: result.outcomes.length,
    deadLetteredCount: result.outcomes.filter(
      ({ outcome }) => outcome === "dead_lettered",
    ).length,
    publishedCount: result.outcomes.filter(
      ({ outcome }) => outcome === "published",
    ).length,
    retryScheduledCount: result.outcomes.filter(
      ({ outcome }) => outcome === "retry_scheduled",
    ).length,
  });
}

/** Recovery dispatcher restricted by the database adapter to A2 events only. */
export function createOutboxDispatcher(
  inngest: Inngest,
  database: OutboxDispatchPort & OperatorAlertPort,
  dependencies: OutboxDispatcherDependencies = productionDependencies,
) {
  const publisher = dependencies.publisher ?? createOutboxPublisher(inngest);
  return inngest.createFunction(
    {
      concurrency: 1,
      id: "dispatch-a2-outbox-v1",
      name: "Dispatch A2 Role Brain outbox events",
      retries: 8,
      triggers: [outboxScanRequestedEvent, cron("*/1 * * * *")],
    },
    async ({ runId, step }) => {
      const summary = await step.run("dispatch-a2-outbox-batch", async () => {
        try {
          const now = dependencies.now();
          return summarize(
            await dispatchOutboxBatch(
              { alerts: database, dispatch: database, publisher },
              {
                batchSize: 50,
                claimToken: dependencies.claimToken(),
                eventTypes: dispatchableOutboxEventTypes,
                leaseSeconds: 300,
                now,
                workerId: safeWorkerId(runId),
              },
            ),
          );
        } catch {
          throw new Error("a2_outbox_dispatch_failed");
        }
      });
      workflowsLogger.info(
        {
          claim_lost_count: summary.claimLostCount,
          claimed_count: summary.claimedCount,
          dead_lettered_count: summary.deadLetteredCount,
          published_count: summary.publishedCount,
          retry_scheduled_count: summary.retryScheduledCount,
        },
        "a2_outbox_dispatch_completed",
      );
      return summary;
    },
  );
}
