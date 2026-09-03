import { createHash, randomUUID } from "node:crypto";

import { cron, type Inngest } from "inngest";

import {
  dispatchCompanyBrainOutboxBatch,
  type CompanyBrainOutboxDispatchPort,
  type OperatorAlertPort,
  type OutboxEventPublisherPort,
} from "@provena/application";

import { workflowsLogger } from "../observability";
import { createOutboxPublisher } from "./outbox-publisher";

const outboxScanRequestedTrigger = Object.freeze({
  event: "provena/outbox.scan.requested.v1",
});

export interface CompanyBrainOutboxDispatcherDependencies {
  readonly claimToken: () => string;
  readonly now: () => Date;
  readonly publisher?: OutboxEventPublisherPort;
}

const productionDependencies = Object.freeze({
  claimToken: randomUUID,
  now: () => new Date(),
});

function workerId(runId: string): string {
  return `inngest:a3:${createHash("sha256").update(runId).digest("hex").slice(0, 28)}`;
}

/** Singleton Company-only dispatcher; its database port accepts no event list. */
export function createCompanyBrainOutboxDispatcher(
  inngest: Inngest,
  database: CompanyBrainOutboxDispatchPort & OperatorAlertPort,
  dependencies: CompanyBrainOutboxDispatcherDependencies = productionDependencies,
) {
  const publisher = dependencies.publisher ?? createOutboxPublisher(inngest);
  return inngest.createFunction(
    {
      concurrency: 1,
      id: "dispatch-a3-company-brain-outbox-v1",
      name: "Dispatch A3 Company Brain outbox events",
      retries: 8,
      triggers: [outboxScanRequestedTrigger, cron("*/1 * * * *")],
    },
    async ({ runId, step }) => {
      const recovered = await step.run("recover-a3-company-brain-jobs", () =>
        database.recoverCompanyBrainGenerations(25),
      );
      const summary = await step.run(
        "dispatch-a3-company-brain-batch",
        async () => {
          const result = await dispatchCompanyBrainOutboxBatch(
            { alerts: database, dispatch: database, publisher },
            {
              batchSize: 50,
              claimToken: dependencies.claimToken(),
              leaseSeconds: 300,
              now: dependencies.now(),
              workerId: workerId(runId),
            },
          );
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
            recoveredCount: recovered.length,
            retryScheduledCount: result.outcomes.filter(
              ({ outcome }) => outcome === "retry_scheduled",
            ).length,
          });
        },
      );
      workflowsLogger.info(
        {
          claim_lost_count: summary.claimLostCount,
          claimed_count: summary.claimedCount,
          dead_lettered_count: summary.deadLetteredCount,
          published_count: summary.publishedCount,
          recovered_count: summary.recoveredCount,
          retry_scheduled_count: summary.retryScheduledCount,
        },
        "a3_company_brain_outbox_dispatch_completed",
      );
      return summary;
    },
  );
}
