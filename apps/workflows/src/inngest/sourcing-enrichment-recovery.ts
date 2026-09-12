import { randomUUID } from "node:crypto";

import { cron, type Inngest } from "inngest";

import {
  parseRecoverSourcingEnrichmentWorkResult,
  type SourcingEnrichmentStore,
} from "@provena/application";
import {
  sourcingRunEnrichRequestedEnvelopeSchema,
  sourcingRunEnrichRequestedEventName,
  type SourcingRunEnrichRequestedEnvelope,
} from "@provena/contracts";

export type SourcingEnrichmentRecoveryEvent = Readonly<{
  data: SourcingRunEnrichRequestedEnvelope;
  id: string;
  name: typeof sourcingRunEnrichRequestedEventName;
}>;

/** IDs and closed state only cross the durable workflow boundary. */
export interface SourcingEnrichmentRecoverySteps {
  run(id: string, operation: () => Promise<unknown>): Promise<unknown>;
  sendEvent(
    id: string,
    event: SourcingEnrichmentRecoveryEvent,
  ): Promise<unknown>;
}

export type SourcingEnrichmentRecoverySummary = Readonly<{
  expiredCallingCount: number;
  outcome: "completed" | "unavailable";
  redelivered: number;
}>;

// A re-delivery shares one identity per ten minutes, so a slow Run that is
// still working is not woken by every scan.
const redeliveryBucketMilliseconds = 10 * 60_000;

/**
 * Bounded recovery of already persisted enrichment intent. The database marks
 * expired calls terminal unknown; Runs that still have pending work receive
 * their own IDs-only request again. Recovery never admits or dispatches a call.
 */
export async function recoverSourcingEnrichment(
  store: Pick<SourcingEnrichmentStore, "recoverSourcingEnrichmentWork">,
  steps: SourcingEnrichmentRecoverySteps,
  correlationId: string,
  now: Date,
): Promise<SourcingEnrichmentRecoverySummary> {
  let recovered;
  try {
    recovered = parseRecoverSourcingEnrichmentWorkResult(
      await steps.run("recover-sourcing-enrichment-work", () =>
        store.recoverSourcingEnrichmentWork({ correlationId, maximumRuns: 25 }),
      ),
    );
  } catch {
    return { expiredCallingCount: 0, outcome: "unavailable", redelivered: 0 };
  }
  const bucket = Math.floor(now.valueOf() / redeliveryBucketMilliseconds);
  let redelivered = 0;
  for (let index = 0; index < recovered.runs.length; index += 1) {
    const run = recovered.runs[index];
    if (run === undefined) continue;
    const data = sourcingRunEnrichRequestedEnvelopeSchema.safeParse({
      candidacyId: null,
      causationId: run.causationId,
      companyId: run.companyId,
      correlationId: run.correlationId,
      outboxEventId: run.outboxEventId,
      recordId: run.sourcingRunId,
      roleId: run.roleId,
      schemaVersion: 1,
    });
    if (!data.success) continue;
    await steps.sendEvent(`redeliver-sourcing-enrichment-${index}`, {
      data: data.data,
      id: `sourcing-enrichment-recovery:${run.outboxEventId}:${run.completionRevision}:${bucket}`,
      name: sourcingRunEnrichRequestedEventName,
    });
    redelivered += 1;
  }
  return {
    expiredCallingCount: recovered.expiredCallingCount,
    outcome: "completed",
    redelivered,
  };
}

export function createRecoverSourcingEnrichment(
  inngest: Inngest,
  store: Pick<SourcingEnrichmentStore, "recoverSourcingEnrichmentWork">,
  dependencies: Readonly<{
    correlationId: () => string;
    now: () => Date;
  }> = { correlationId: randomUUID, now: () => new Date() },
) {
  return inngest.createFunction(
    {
      concurrency: 1,
      id: "recover-sourcing-enrichment-v1",
      name: "Recover persisted sourcing enrichment work",
      retries: 8,
      triggers: [cron("*/5 * * * *")],
    },
    async ({ step }) =>
      recoverSourcingEnrichment(
        store,
        step,
        dependencies.correlationId(),
        dependencies.now(),
      ),
  );
}
