import { createHash, randomUUID } from "node:crypto";

import { cron, type Inngest } from "inngest";

import {
  dispatchOutboxBatch,
  type OperatorAlertPort,
  type OutboxDispatchPort,
  type OutboxEventPublisherPort,
} from "@provena/application";
import { a2OutboxEventNames } from "@provena/contracts";

import { workflowsLogger } from "../observability";
import { createOutboxPublisher } from "./outbox-publisher";

const outboxScanRequestedTrigger = Object.freeze({
  event: "provena/outbox.scan.requested.v1",
});

export interface A2OutboxDispatcherDependencies {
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
  const count = (value: (typeof result.outcomes)[number]["outcome"]): number =>
    result.outcomes.filter(({ outcome }) => outcome === value).length;
  return Object.freeze({
    claimLostCount: count("claim_lost"),
    claimedCount: result.outcomes.length,
    deadLetteredCount: count("dead_lettered"),
    publishedCount: count("published"),
    retryScheduledCount: count("retry_scheduled"),
  });
}

/** Preserve A2's exact two-event dispatch boundary beside the generic lane. */
export function createA2OutboxDispatcher(
  inngest: Inngest,
  database: OutboxDispatchPort & OperatorAlertPort,
  dependencies: A2OutboxDispatcherDependencies = productionDependencies,
) {
  const publisher = dependencies.publisher ?? createOutboxPublisher(inngest);
  return inngest.createFunction(
    {
      concurrency: 1,
      id: "dispatch-a2-outbox-v1",
      name: "Dispatch A2 Role Brain outbox events",
      retries: 8,
      triggers: [outboxScanRequestedTrigger, cron("*/1 * * * *")],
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
                eventTypes: a2OutboxEventNames,
                leaseSeconds: 300,
                now,
                workerId: safeWorkerId(runId),
              },
            ),
          );
        } catch (cause) {
          throw new Error("a2_outbox_dispatch_failed", { cause });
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
