import { randomUUID } from "node:crypto";
import { cron, type Inngest } from "inngest";
import {
  linkedInDeliveryObservationLimit,
  observeLinkedInDelivery,
  type LinkedInDeliveryObservationPorts,
} from "@provena/application";

const observationBudgetMilliseconds = 180_000;

export type ObserveLinkedInDeliveryRuntime = Readonly<{
  store: LinkedInDeliveryObservationPorts["store"];
  /** Scoped campaign-lead reads only; null unless the delivery gate, key and
   * workspace are set. */
  provider: LinkedInDeliveryObservationPorts["provider"] | null;
  workspaceId: string | null;
}>;

/** Bounded delivery readback of scoped campaign-lead connection and message
 * facts after an import. Sent observation and acceptance are recorded at the
 * database clock, never from provider activity clocks. Every ten
 * minutes, never a mutation. With the gate off it returns `disabled` without
 * claiming. One private step; only observation ids and outcome codes leave it.
 * Zero retries and concurrency 1: the next sweep resumes from PostgreSQL. */
export function createObserveLinkedInDelivery(
  inngest: Inngest,
  runtime: ObserveLinkedInDeliveryRuntime,
  dependencies: Readonly<{ now: () => Date }> = { now: () => new Date() },
) {
  return inngest.createFunction(
    {
      id: "observe-linkedin-delivery-v1",
      name: "Observe LinkedIn delivery",
      retries: 0,
      concurrency: 1,
      triggers: [cron("*/10 * * * *")],
    },
    async ({ step }) =>
      step.run("observe-linkedin-delivery", async () => {
        if (runtime.provider === null || runtime.workspaceId === null)
          return { outcome: "disabled" as const, observations: [] };
        try {
          const result = await observeLinkedInDelivery(
            {
              store: runtime.store,
              provider: runtime.provider,
              workspaceId: runtime.workspaceId,
            },
            {
              limit: linkedInDeliveryObservationLimit,
              claimToken: randomUUID(),
              correlationId: randomUUID(),
            },
            {
              now: dependencies.now,
              deadline: new Date(
                dependencies.now().getTime() + observationBudgetMilliseconds,
              ),
            },
          );
          if (result.outcome !== "processed")
            return { outcome: result.outcome, observations: [] };
          return {
            outcome: "processed" as const,
            observations: result.observations.map((observation) => ({
              observationId: observation.observationId,
              outcome: observation.outcome,
            })),
          };
        } catch {
          throw new Error("linkedin_delivery_observation_failed");
        }
      }),
  );
}
