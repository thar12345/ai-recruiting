import { randomUUID } from "node:crypto";

import {
  renewGoogleCalendarChannel,
  type GoogleCalendarRenewalResult,
} from "@provena/application";
import { cron, RetryAfterError, type Inngest } from "inngest";

import type { GoogleCalendarRuntime } from "../lib/google-calendar";
import { workflowsLogger } from "../observability";

/** Daily at 04:43 UTC, off the hour and away from the busy top-of-hour jobs. */
export const renewGoogleCalendarChannelsSchedule = "43 4 * * *";
/**
 * Two retries cover a transient token or database error. A retried step
 * stages a fresh channel id over any its failed attempt left. A failed watch
 * or a settle that threw discards its staged channel and keeps the claim, and
 * a watched channel that never went live is stopped, so a retry stages a new
 * one; a refused settle is not retried and waits for the next daily run, as
 * does a connection whose retries run out. A channel whose stop failed lapses
 * on its own. Overlap only requests a sync.
 */
export const renewGoogleCalendarChannelsRetries = 2;
/** One claim's batch; claims repeat until a batch comes back short. */
const renewalLimit = 25;
/** A seven-day channel is first claimed about day 4, 72 hours before it
 * expires, which leaves two more daily runs to catch a failed or missed
 * renewal. Each connection is then renewed about every four days, so 200 a
 * day covers about 800 connections. */
const renewalBatches = 8;
/** A refresh lease lasts a minute; a busy one is retried after it lapses. */
const busyRetryDelay = "65s";

/**
 * Google watch channels last about seven days. Once a day this claims every
 * live connection whose channel expires within 72 hours (or that holds no
 * channel or no known expiry), opens a new channel and stops the old one, one
 * step per connection. Steps
 * return identifiers and codes only. One run at a time.
 */
export function createRenewGoogleCalendarChannels(
  inngest: Inngest,
  runtime: GoogleCalendarRuntime,
) {
  return inngest.createFunction(
    {
      id: "renew-google-calendar-channels-v1",
      name: "Renew Google Calendar channels",
      retries: renewGoogleCalendarChannelsRetries,
      concurrency: { limit: 1 },
      triggers: [cron(renewGoogleCalendarChannelsSchedule)],
    },
    async ({ attempt, step }) => {
      const deps = runtime.renewal;
      if (!runtime.available || deps === null) return { available: false };
      const outcomes: Record<string, number> = {};
      let connections = 0;
      for (let batch = 0; batch < renewalBatches; batch += 1) {
        const { claimToken, claims } = await step.run(
          `claim-google-calendar-renewals-${batch}`,
          async () => {
            const token = randomUUID();
            try {
              return {
                claimToken: token,
                claims: (
                  await deps.store.claimGoogleCalendarRenewals(
                    token,
                    renewalLimit,
                  )
                ).map(({ connectionId, publicId }) => ({
                  connectionId,
                  publicId,
                })),
              };
            } catch {
              throw new Error("google_calendar_renewal_claim_failed");
            }
          },
        );
        for (const claim of claims) {
          const outcome = await step.run(
            `renew-${claim.connectionId}`,
            async () => {
              let result: GoogleCalendarRenewalResult;
              try {
                result = await renewGoogleCalendarChannel(
                  deps,
                  claim,
                  claimToken,
                  attempt >= renewGoogleCalendarChannelsRetries,
                );
              } catch {
                // Run history keeps the code only: a driver error can carry
                // values. The last attempt settles for this connection, so the
                // run goes on to the others it claimed, and surfaces a channel
                // with a day or less left.
                if (attempt < renewGoogleCalendarChannelsRetries)
                  throw new Error("google_calendar_renewal_failed");
                await deps.store
                  .flagGoogleCalendarChannelAtRisk(
                    claim.connectionId,
                    claimToken,
                    {
                      permanent: false,
                      errorCode: "google_calendar_renewal_failed",
                    },
                  )
                  .catch(() => undefined);
                return "failed" as const;
              }
              workflowsLogger.info(
                {
                  connection_id: claim.connectionId,
                  error_code: result.errorCode,
                  outcome: result.outcome,
                  stop_error_code: result.stopErrorCode,
                },
                "google_calendar_channel_renewal",
              );
              if (
                result.retryable &&
                attempt < renewGoogleCalendarChannelsRetries
              )
                throw result.outcome === "retry"
                  ? new RetryAfterError(
                      result.errorCode ?? "google_calendar_renewal_retry",
                      busyRetryDelay,
                    )
                  : new Error(
                      result.errorCode ?? "google_calendar_renewal_failed",
                    );
              return result.outcome;
            },
          );
          outcomes[outcome] = (outcomes[outcome] ?? 0) + 1;
        }
        connections += claims.length;
        if (claims.length < renewalLimit) break;
      }
      return { available: true, connections, outcomes };
    },
  );
}
