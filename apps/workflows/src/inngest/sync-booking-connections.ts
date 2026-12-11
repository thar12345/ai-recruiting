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
/** Claimed per provider, so connections of one provider can never take every
 * slot from another's. */
export const syncBookingConnectionsPerProvider = 10;

/**
 * Catches bookings a lost webhook missed: for each provider this worker can
 * reach whose runtime sets `catchUp` (Google Calendar syncs in its own
 * function), up to ten live connections each have their bookings changed since
 * their cursor replayed through `private.apply_meeting_booking`, the same door
 * webhooks use, so the drop rule holds for both paths. A Calendly connection
 * resumes its paced catch-up where the last run stopped, and has a disabled or
 * missing subscription re-created. A token close to expiry is refreshed under
 * the connection's token lease and stored before the replay.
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
              const claimed = await deps.store.claimBookingSync(
                provider,
                token,
                syncBookingConnectionsPerProvider,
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
      let subscriptionsRepaired = 0;
      let subscriptionCleanupsFailed = 0;
      let skippedCandidates = 0;
      for (const connectionId of claims) {
        const result = await step.run(`reconcile-${connectionId}`, async () => {
          try {
            const claim = await deps.store.loadBookingSyncClaim(
              connectionId,
              claimToken,
            );
            if (claim === null)
              return {
                outcome: "claim_lost",
                subscriptionRepaired: false,
                subscriptionCleanupFailed: false,
                skippedCandidates: 0,
              };
            const summary = await syncBookingConnection(
              deps,
              claim,
              claimToken,
            );
            return {
              outcome: summary.outcome,
              subscriptionRepaired: summary.subscriptionRepaired,
              subscriptionCleanupFailed: summary.subscriptionCleanupFailed,
              skippedCandidates: summary.skippedCandidates,
            };
          } catch {
            throw new Error("booking_sync_failed");
          }
        });
        outcomes[result.outcome] = (outcomes[result.outcome] ?? 0) + 1;
        if (result.subscriptionRepaired) subscriptionsRepaired += 1;
        if (result.subscriptionCleanupFailed) subscriptionCleanupsFailed += 1;
        skippedCandidates += result.skippedCandidates;
      }
      return {
        available: true,
        connections: claims.length,
        outcomes,
        subscriptionsRepaired,
        subscriptionCleanupsFailed,
        skippedCandidates,
        redacted,
      };
    },
  );
}
