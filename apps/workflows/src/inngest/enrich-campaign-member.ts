import { eventType, NonRetriableError, type Inngest } from "inngest";

import {
  failEnrichmentMemberDelivery,
  runEnrichmentMember,
  type ContactEnrichmentPort,
  type EnrichmentMemberStore,
} from "@provena/application";
import {
  campaignMemberEnrichmentRequestedEventName,
  campaignMemberEnrichmentRequestedSchema,
  type CampaignMemberEnrichmentRequested,
} from "@provena/contracts";

export const campaignMemberEnrichmentRequestedEvent = eventType(
  campaignMemberEnrichmentRequestedEventName,
  { schema: campaignMemberEnrichmentRequestedSchema, version: "1" },
);

/** Workflow-history bound only; SQL owns all paid, rolling and ambiguity budgets. */
export const enrichmentMemberMaximumCycles = 32;

function delivery(data: CampaignMemberEnrichmentRequested) {
  return {
    target: {
      kind: "child" as const,
      workItemId: data.workItemId,
      membershipId: data.membershipId,
      generation: data.generation,
      requestOutboxId: data.requestOutboxId,
    },
    expectedDeliveryOrdinal: data.deliveryOrdinal,
    correlationId: data.correlationId,
  };
}

export async function deadLetterEnrichmentMember(
  store: Pick<
    EnrichmentMemberStore,
    "acknowledgeEnrichmentDelivery" | "failUnadmittedEnrichmentWork"
  >,
  eventData: unknown,
) {
  const parsed = campaignMemberEnrichmentRequestedSchema.safeParse(eventData);
  if (!parsed.success) return { outcome: "invalid_event" as const };
  const result = await failEnrichmentMemberDelivery(
    store,
    delivery(parsed.data),
  );
  if (result.outcome === "unavailable")
    throw new Error("enrichment_member_failure_unavailable");
  return result;
}

/**
 * Every wake gets a new step identity and repeats durable admission. The sole
 * sensitive step contains profile lookup, provider response and settlement; its
 * output contains only validated work facts. Sleeps never retain a call permit.
 */
export function createEnrichCampaignMember(
  inngest: Inngest,
  store: EnrichmentMemberStore,
  provider: ContactEnrichmentPort,
  dependencies: Readonly<{ now: () => Date }> = { now: () => new Date() },
) {
  return inngest.createFunction(
    {
      id: "enrich-campaign-member-v1",
      name: "Enrich a published campaign member",
      concurrency: [{ limit: 2 }, { key: "event.data.workItemId", limit: 1 }],
      retries: 5,
      triggers: [campaignMemberEnrichmentRequestedEvent],
      onFailure: async ({ event, step }) =>
        step.run("fail-unadmitted-enrichment-member", () =>
          deadLetterEnrichmentMember(store, event.data.event.data),
        ),
    },
    async ({ event, step }) => {
      const parsed = campaignMemberEnrichmentRequestedSchema.safeParse(
        event.data,
      );
      if (!parsed.success)
        throw new NonRetriableError("enrichment_member_invalid_event");
      const data = parsed.data;
      const command = delivery(data);
      for (let cycle = 0; cycle < enrichmentMemberMaximumCycles; cycle += 1) {
        const result = await step.run(
          `enrich-and-settle-member-${cycle}`,
          async () => {
            const operation = await runEnrichmentMember(
              { store, provider },
              command,
              dependencies,
            );
            if (operation.outcome === "unavailable")
              throw new Error("enrichment_member_unavailable");
            return operation;
          },
        );
        const state =
          result.outcome === "resolved" || result.outcome === "settled"
            ? result.workState
            : null;
        if (state?.state !== "waiting") return result;
        if (cycle === enrichmentMemberMaximumCycles - 1) {
          // M4 persisted this wait's recovery_at and current claimed ordinal.
          // CE-05 wakes it with a new ordinal without spending lost-fanout budget.
          return {
            outcome: "deferred" as const,
            workItemId: data.workItemId,
            generation: data.generation,
            nextEligibleAt: state.nextEligibleAt,
          };
        }
        await step.sleepUntil(
          `wait-for-enrichment-admission-${cycle}`,
          new Date(state.nextEligibleAt),
        );
      }
      throw new NonRetriableError("enrichment_member_cycle_invariant");
    },
  );
}
