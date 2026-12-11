import { randomUUID } from "node:crypto";

import {
  syncBookingConnection,
  type MeetingBookingRetentionStore,
} from "@provena/application";
import type { BookingProvider } from "@provena/contracts";
import { cron, type Inngest } from "inngest";

import type { BookingSyncRuntime } from "../lib/booking-sync";

/** Hourly, off the hour so it does not join every other top-of-hour job. */
export const syncBookingConnectionsSchedule = "17 * * * *";
/** One retry covers a database error around the claim; each connection's
 * lease expires after ten minutes, so a retried run cannot double-apply. */
export const syncBookingConnectionsRetries = 1;
const connectionLimit = 10;

/**
 * Catches bookings a lost webhook missed: for each provider this worker can
 * reach, each live connection's bookings changed since its cursor are
 * replayed through `private.apply_meeting_booking`, the same door webhooks
 * use, so the drop rule holds for both paths. A token close to expiry is
 * refreshed under the connection's token lease and stored before the replay.
 * The id and step names keep their cal.com names until the wrappers are
 * dropped. Steps return identifiers and counts only. One run at a time.
 */
export function createSyncBookingConnections(
  inngest: Inngest,
  runtime: BookingSyncRuntime,
  retention: MeetingBookingRetentionStore,
) {
  return inngest.createFunction(
    {
      id: "reconcile-calcom-bookings-v1",
      name: "Sync booking connections",
      retries: syncBookingConnectionsRetries,
      concurrency: { limit: 1 },
      triggers: [cron(syncBookingConnectionsSchedule)],
    },
    async ({ step }) => {
      // Retention runs whether or not any provider is reachable from here.
      const redacted = await step.run(
        "redact-dismissed-calcom-bookings",
        async () => {
          try {
            return await retention.redactDismissedMeetingBookings();
          } catch {
            throw new Error("booking_retention_failed");
          }
        },
      );
      const deps = runtime.sync;
      if (!runtime.available || deps === null)
        return { available: false, redacted };
      // The token is minted inside the step: the function body re-runs for
      // every step, and only a step's result is memoized.
      const { claimToken, claims } = await step.run(
        "claim-calcom-connections",
        async () => {
          const token = randomUUID();
          try {
            const connectionIds: string[] = [];
            for (const provider of Object.keys(
              deps.providers,
            ) as BookingProvider[]) {
              if (deps.providers[provider]?.catchUp !== true) continue;
              const remaining = connectionLimit - connectionIds.length;
              if (remaining <= 0) break;
              const claimed = await deps.store.claimBookingSync(
                provider,
                token,
                remaining,
              );
              connectionIds.push(...claimed.map((claim) => claim.connectionId));
            }
            return { claimToken: token, claims: connectionIds };
          } catch {
            throw new Error("booking_sync_claim_failed");
          }
        },
      );
      const outcomes: Record<string, number> = {};
      for (const connectionId of claims) {
        const outcome = await step.run(
          `reconcile-${connectionId}`,
          async () => {
            try {
              const claim = await deps.store.loadBookingSyncClaim(
                connectionId,
                claimToken,
              );
              if (claim === null) return "claim_lost";
              return (await syncBookingConnection(deps, claim, claimToken))
                .outcome;
            } catch {
              throw new Error("booking_sync_failed");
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
