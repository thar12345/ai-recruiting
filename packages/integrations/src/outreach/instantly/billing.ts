import type { Instantly } from "@instantlyai/sdk";
import type { SendingInfrastructurePort } from "@provena/application";

import { parseResponse, type InstantlyCallRunner } from "./client.ts";
import { planDetailsSchema } from "./schemas.ts";

type BillingOperations = Pick<SendingInfrastructurePort, "probe">;

export type BillingOperationOptions = Readonly<{
  now: () => number;
}>;

/**
 * The probe reads plan details because that is the one side-effect-free call
 * that proves both the key and the entitlement. Ordering needs an active
 * Outreach subscription, so `order` is reported only when one is present;
 * reading mailboxes and warm-up needs the key alone. The plan's price is in
 * the same response and is not read.
 */
export function createBillingOperations(
  client: Instantly,
  execute: InstantlyCallRunner,
  options: BillingOperationOptions,
): BillingOperations {
  return {
    probe: (context) =>
      execute("probe", context, async (signal) => {
        const details = parseResponse(
          planDetailsSchema,
          await client.workspaceBilling.getWorkspacePlanDetails({ signal }),
        );
        const planCode = details.subscriptions.outreach.product_id;
        return Object.freeze({
          capabilities: Object.freeze(
            planCode === null
              ? ["read_mailboxes", "warmup"]
              : ["order", "read_mailboxes", "warmup"],
          ),
          observedAt: new Date(options.now()),
          planCode,
          reachable: true,
        });
      }),
  };
}
