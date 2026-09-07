import { parseRecoverEnrichmentWorkResult } from "@provena/application";

import {
  deliverEnrichmentWork,
  type EnrichmentDeliveryDatabase,
  type EnrichmentDeliverySteps,
} from "./enrichment-delivery";

export type EnrichmentRecoverySummary = Readonly<{
  outcome: "completed" | "unavailable";
  batchesExamined: number;
  workItemsExamined: number;
  acknowledged: number;
  acceptedAckUnknown: number;
  stale: number;
  unavailable: number;
}>;

/** Existing reconciliation owns the schedule; this adds no worker or dispatcher. */
export async function recoverEnrichmentDeliveries(
  database: EnrichmentDeliveryDatabase,
  steps: EnrichmentDeliverySteps,
  correlationId: string,
): Promise<EnrichmentRecoverySummary> {
  const unavailable = {
    outcome: "unavailable",
    batchesExamined: 0,
    workItemsExamined: 0,
    acknowledged: 0,
    acceptedAckUnknown: 0,
    stale: 0,
    unavailable: 1,
  } as const;
  try {
    const recovered = parseRecoverEnrichmentWorkResult(
      await steps.run("recover-enrichment-work", async () => {
        try {
          return parseRecoverEnrichmentWorkResult(
            await database.recoverEnrichmentWork({
              batchLimit: 100,
              workItemLimit: 100,
              correlationId,
            }),
          );
        } catch {
          return null;
        }
      }),
    );
    if (recovered === null) return unavailable;
    const counts = {
      acknowledged: 0,
      acceptedAckUnknown: 0,
      stale: 0,
      unavailable: 0,
    };
    // The database independently bounded and ordered both scans. Process both
    // complete returned sets; one failed transport cannot starve the other scope.
    for (const reservation of [
      ...recovered.parentDeliveries,
      ...recovered.childDeliveries,
    ]) {
      const outcome = await deliverEnrichmentWork(database, steps, {
        target: reservation.target,
        expectedDeliveryOrdinal: reservation.deliveryOrdinal,
        correlationId: reservation.correlationId,
      });
      if (outcome === "accepted_ack_unknown") counts.acceptedAckUnknown++;
      else counts[outcome]++;
    }
    return {
      outcome: "completed",
      batchesExamined: recovered.batchesExamined,
      workItemsExamined: recovered.workItemsExamined,
      ...counts,
    };
  } catch {
    return unavailable;
  }
}
