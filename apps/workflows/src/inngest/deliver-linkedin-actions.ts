import { randomUUID } from "node:crypto";
import { cron, type Inngest } from "inngest";
import {
  linkedInDeliveryMaximumSlotsPerRun,
  processLinkedInDeliverySlots,
  type LinkedInDeliveryProcessorPorts,
} from "@provena/application";

const deliveryBudgetMilliseconds = 180_000;

export type DeliverLinkedInActionsRuntime = Readonly<{
  store: LinkedInDeliveryProcessorPorts["store"];
  idempotency: LinkedInDeliveryProcessorPorts["idempotency"];
  /** Null unless `HEYREACH_DELIVERY_ENABLED`, key and workspace are set. */
  provider: LinkedInDeliveryProcessorPorts["provider"] | null;
  workspaceId: string | null;
  credentialSha256: string | null;
}>;

/** Positive LinkedIn delivery: claims fair per-sender slots, then admits,
 * marks and performs one-lead imports and campaign Starts at HeyReach. With
 * the gate off it returns `disabled` before touching the store, so nothing is
 * claimed and no reservation is spent. One private step keeps profile URLs,
 * names and copy out of run history; only dispatch ids and outcome codes leave
 * it. Zero retries: a dispatch is durable before the call and an ambiguous
 * outcome settles `unknown`, never retried, so the next sweep resumes from
 * PostgreSQL. Concurrency 1 keeps a single claimant; the throttle bounds the
 * sweep rate whatever the cron backlog. */
export function createDeliverLinkedInActions(
  inngest: Inngest,
  runtime: DeliverLinkedInActionsRuntime,
  dependencies: Readonly<{ now: () => Date }> = { now: () => new Date() },
) {
  return inngest.createFunction(
    {
      id: "deliver-linkedin-actions-v1",
      name: "Deliver LinkedIn actions",
      retries: 0,
      concurrency: 1,
      throttle: { limit: 5, period: "1m" },
      triggers: [cron("* * * * *")],
    },
    async ({ step }) =>
      step.run("deliver-linkedin-actions", async () => {
        if (
          runtime.provider === null ||
          runtime.workspaceId === null ||
          runtime.credentialSha256 === null
        )
          return { outcome: "disabled" as const, slots: [] };
        try {
          const result = await processLinkedInDeliverySlots(
            {
              store: runtime.store,
              idempotency: runtime.idempotency,
              provider: runtime.provider,
              workspaceId: runtime.workspaceId,
              credentialSha256: runtime.credentialSha256,
            },
            {
              limit: linkedInDeliveryMaximumSlotsPerRun,
              claimToken: randomUUID(),
              correlationId: randomUUID(),
            },
            {
              now: dependencies.now,
              deadline: new Date(
                dependencies.now().getTime() + deliveryBudgetMilliseconds,
              ),
            },
          );
          if (result.outcome !== "processed")
            return { outcome: result.outcome, slots: [] };
          return {
            outcome: "processed" as const,
            slots: result.slots.map((slot) => ({
              dispatchId: slot.dispatchId,
              outcome: slot.outcome,
            })),
          };
        } catch {
          throw new Error("linkedin_delivery_processing_failed");
        }
      }),
  );
}
