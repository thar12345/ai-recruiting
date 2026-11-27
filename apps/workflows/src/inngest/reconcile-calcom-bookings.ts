import { randomUUID } from "node:crypto";

import {
  reconcileCalcomConnection,
  type CalcomRetentionStore,
} from "@provena/application";
import { cron, type Inngest } from "inngest";

import type { CalcomRuntime } from "../lib/calcom";

/** Hourly, off the hour so it does not join every other top-of-hour job. */
export const reconcileCalcomBookingsSchedule = "17 * * * *";
/** One retry covers a database error around the claim; each connection's
 * lease expires after ten minutes, so a retried run cannot double-apply. */
export const reconcileCalcomBookingsRetries = 1;
const connectionLimit = 10;

/**
 * Catches bookings a lost webhook missed: each live connection's bookings
 * updated since its cursor are replayed through `private.apply_calcom_booking`,
 * the same door webhooks use, so the drop rule holds for both paths. OAuth
 * tokens are refreshed here when close to expiry. Steps return identifiers
 * and counts only. One run at a time.
 */
export function createReconcileCalcomBookings(
  inngest: Inngest,
  runtime: CalcomRuntime,
  retention: CalcomRetentionStore,
) {
  return inngest.createFunction(
    {
      id: "reconcile-calcom-bookings-v1",
      name: "Reconcile cal.com bookings",
      retries: reconcileCalcomBookingsRetries,
      concurrency: { limit: 1 },
      triggers: [cron(reconcileCalcomBookingsSchedule)],
    },
    async ({ step }) => {
      // Retention runs whether or not cal.com is reachable from here.
      const redacted = await step.run(
        "redact-dismissed-calcom-bookings",
        async () => {
          try {
            return await retention.redactDismissedCalcomBookings();
          } catch {
            throw new Error("calcom_retention_failed");
          }
        },
      );
      const deps = runtime.reconcile;
      if (!runtime.available || deps === null)
        return { available: false, redacted };
      // The token is minted inside the step: the function body re-runs for
      // every step, and only a step's result is memoized.
      const { claimToken, claims } = await step.run(
        "claim-calcom-connections",
        async () => {
          const token = randomUUID();
          try {
            return {
              claimToken: token,
              claims: (
                await deps.store.claimCalcomReconcile(token, connectionLimit)
              ).map((claim) => claim.connectionId),
            };
          } catch {
            throw new Error("calcom_reconcile_claim_failed");
          }
        },
      );
      const outcomes: Record<string, number> = {};
      for (const connectionId of claims) {
        const outcome = await step.run(
          `reconcile-${connectionId}`,
          async () => {
            try {
              const claim = await deps.store.loadCalcomReconcileClaim(
                connectionId,
                claimToken,
              );
              if (claim === null) return "claim_lost";
              return (await reconcileCalcomConnection(deps, claim, claimToken))
                .outcome;
            } catch {
              throw new Error("calcom_reconcile_failed");
            }
          },
        );
        outcomes[outcome] = (outcomes[outcome] ?? 0) + 1;
      }
      return {
        available: true,
        connections: claims.length,
        outcomes,
        redacted,
      };
    },
  );
}
