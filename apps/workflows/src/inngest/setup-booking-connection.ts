import {
  processBookingConnectionWork,
  type BookingConnectionWorkResult,
} from "@provena/application";
import {
  calcomConnectionSetupRequestedEnvelopeSchema,
  calcomConnectionSetupRequestedEventName,
} from "@provena/contracts";
import { cron, eventType, NonRetriableError, type Inngest } from "inngest";

import type { BookingSyncRuntime } from "../lib/booking-sync";

export const calcomConnectionSetupRequestedEvent = eventType(
  calcomConnectionSetupRequestedEventName,
  { schema: calcomConnectionSetupRequestedEnvelopeSchema, version: "1" },
);

/** The sweep that picks up a lost event, an interrupted claim or a retry. */
export const setupBookingConnectionSchedule = "*/5 * * * *";
/**
 * Two retries cover a database error around the claim. The work itself is
 * fenced in SQL: a retried run either finds nothing due or reclaims only after
 * the five-minute lease, and replaces rather than doubles the webhook.
 */
export const setupBookingConnectionRetries = 2;
const sweepLimit = 10;

function summary(result: BookingConnectionWorkResult) {
  return Object.freeze({
    outcome: result.outcome,
    provider: result.provider,
    connectionId: result.connectionId,
    errorCode: result.errorCode,
  });
}

async function attempt(
  runtime: BookingSyncRuntime,
  connectionId: string | null,
): Promise<ReturnType<typeof summary>> {
  if (runtime.connectionWork === null)
    return summary({
      outcome: "idle",
      provider: null,
      connectionId: null,
      errorCode: null,
    });
  try {
    return summary(
      await processBookingConnectionWork(runtime.connectionWork, connectionId),
    );
  } catch {
    // Run history keeps the code only: a driver error can carry query values.
    throw new Error("booking_connection_work_failed");
  }
}

/**
 * Validates a hiring manager's pasted key or exchanges their OAuth code, then
 * creates Provena's own subscription with their booking provider; on
 * disconnect it removes that subscription. Each claim names its provider and
 * is handed to that provider's adapter; work for a provider this worker cannot
 * reach stays queued. The connect doors wrote the durable intent and the
 * encrypted credential; the step decrypts it, calls the provider outside any
 * transaction and returns identifiers and codes only. A teardown that must
 * refresh a token does so under the connection's token lease. The id and
 * event name keep their cal.com names until the wrappers are dropped. One run
 * per connection, four overall: connects are rare and each makes a handful of
 * calls.
 */
export function createSetupBookingConnection(
  inngest: Inngest,
  runtime: BookingSyncRuntime,
) {
  return inngest.createFunction(
    {
      id: "setup-calcom-connection-v1",
      name: "Set up a booking connection",
      retries: setupBookingConnectionRetries,
      concurrency: [{ limit: 4 }, { key: "event.data.recordId", limit: 1 }],
      triggers: [
        calcomConnectionSetupRequestedEvent,
        cron(setupBookingConnectionSchedule),
      ],
    },
    async ({ event, step }) => {
      if (!runtime.available) return { available: false };
      if (event.name === calcomConnectionSetupRequestedEventName) {
        const parsed = calcomConnectionSetupRequestedEnvelopeSchema.safeParse(
          event.data,
        );
        if (!parsed.success)
          throw new NonRetriableError("booking_setup_event_invalid");
        return step.run("process-calcom-connection", () =>
          attempt(runtime, parsed.data.recordId),
        );
      }
      const outcomes: Record<string, number> = {};
      for (let index = 0; index < sweepLimit; index += 1) {
        const result = await step.run(
          `process-due-calcom-connection-${index}`,
          () => attempt(runtime, null),
        );
        if (result.outcome === "idle") break;
        outcomes[result.outcome] = (outcomes[result.outcome] ?? 0) + 1;
      }
      return { available: true, outcomes };
    },
  );
}
