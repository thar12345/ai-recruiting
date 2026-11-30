import "server-only";

import { createHash } from "node:crypto";

import type { HeyReachDeliveryPort } from "@provena/application";
import type { WorkflowsConfig } from "@provena/config/workflows";
import { createHeyReachDelivery } from "@provena/integrations/heyreach/delivery";

export type HeyReachPositiveDeliveryProvider = Pick<
  HeyReachDeliveryPort,
  | "addLead"
  | "startCampaign"
  | "readCampaign"
  | "readListLead"
  | "readCampaignLeadPage"
>;

export type HeyReachPositiveDeliveryRuntime = Readonly<{
  provider: HeyReachPositiveDeliveryProvider | null;
  workspaceId: string | null;
  /** Lowercase hex sha256 of the configured key. The dispatch mark compares
   * it with the digest bound to the delivery capability evidence, so rotating
   * the key lapses every authorization. The key never leaves this module. */
  credentialSha256: string | null;
}>;

const disabled: HeyReachPositiveDeliveryRuntime = Object.freeze({
  provider: null,
  workspaceId: null,
  credentialSha256: null,
});

/** Positive LinkedIn delivery: one-lead import, campaign Start and the scoped
 * readback that proves them. Its exact-`1` gate is independent of controls,
 * preparation, inbox and manual replies. Even with the gate on, the database
 * refuses every effect without operator-recorded authority, budget, window and
 * a calendar-proven prepared stage. Pause, Stop and readSequence are not
 * exposed, so the delivery worker can reach no other HeyReach mutation. */
export function createHeyReachPositiveDelivery(
  config: Pick<
    WorkflowsConfig,
    "heyReachApiKey" | "heyReachWorkspaceId" | "heyReachDeliveryEnabled"
  >,
  fetchApi: typeof fetch,
): HeyReachPositiveDeliveryRuntime {
  if (
    !config.heyReachDeliveryEnabled ||
    config.heyReachApiKey === undefined ||
    config.heyReachWorkspaceId === undefined
  )
    return disabled;
  const delivery = createHeyReachDelivery({
    apiKey: config.heyReachApiKey,
    workspaceId: config.heyReachWorkspaceId,
    fetchApi,
  });
  return Object.freeze({
    provider: Object.freeze({
      addLead: delivery.addLead.bind(delivery),
      startCampaign: delivery.startCampaign.bind(delivery),
      readCampaign: delivery.readCampaign.bind(delivery),
      readListLead: delivery.readListLead.bind(delivery),
      readCampaignLeadPage: delivery.readCampaignLeadPage.bind(delivery),
    }),
    workspaceId: config.heyReachWorkspaceId,
    credentialSha256: createHash("sha256")
      .update(config.heyReachApiKey, "utf8")
      .digest("hex"),
  });
}

/** Observation reads only scoped campaign-lead pages, never a mutation. */
export function heyReachDeliveryObservationProvider(
  runtime: HeyReachPositiveDeliveryRuntime,
): Pick<HeyReachDeliveryPort, "readCampaignLeadPage"> | null {
  if (runtime.provider === null) return null;
  return Object.freeze({
    readCampaignLeadPage: runtime.provider.readCampaignLeadPage,
  });
}
