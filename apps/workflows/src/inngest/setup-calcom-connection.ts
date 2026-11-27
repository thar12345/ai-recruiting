import {
  processCalcomConnectionWork,
  type CalcomConnectionWorkResult,
} from "@provena/application";
import {
  calcomConnectionSetupRequestedEnvelopeSchema,
  calcomConnectionSetupRequestedEventName,
} from "@provena/contracts";
import { cron, eventType, NonRetriableError, type Inngest } from "inngest";

import type { CalcomRuntime } from "../lib/calcom";

export const calcomConnectionSetupRequestedEvent = eventType(
  calcomConnectionSetupRequestedEventName,
  { schema: calcomConnectionSetupRequestedEnvelopeSchema, version: "1" },
);

/** The sweep that picks up a lost event, an interrupted claim or a retry. */
export const setupCalcomConnectionSchedule = "*/5 * * * *";
/**
 * Two retries cover a database error around the claim. The work itself is
 * fenced in SQL: a retried run either finds nothing due or reclaims only after
 * the five-minute lease, and replaces rather than doubles the webhook.
 */
export const setupCalcomConnectionRetries = 2;
const sweepLimit = 10;

function summary(result: CalcomConnectionWorkResult) {
  return Object.freeze({
    outcome: result.outcome,
    connectionId: result.connectionId,
    errorCode: result.errorCode,
  });
}

async function attempt(
  runtime: CalcomRuntime,
  connectionId: string | null,
): Promise<ReturnType<typeof summary>> {
  if (runtime.dependencies === null)
    return summary({ outcome: "idle", connectionId: null, errorCode: null });
  try {
    return summary(
      await processCalcomConnectionWork(runtime.dependencies, connectionId),
    );
  } catch {
    // Run history keeps the code only: a driver error can carry query values.
    throw new Error("calcom_connection_work_failed");
  }
}

/**
 * Validates a hiring manager's pasted key or exchanges their OAuth code, then
 * creates Provena's own booking webhook in their cal.com; on disconnect it
 * removes that webhook. The connect doors wrote the durable intent and the
 * encrypted credential; the step decrypts it, calls cal.com outside any
 * transaction and returns identifiers and codes only. One run per connection,
 * four overall: connects are rare and each makes a handful of calls.
 */
export function createSetupCalcomConnection(
  inngest: Inngest,
  runtime: CalcomRuntime,
) {
  return inngest.createFunction(
    {
      id: "setup-calcom-connection-v1",
      name: "Set up a cal.com connection",
      retries: setupCalcomConnectionRetries,
      concurrency: [{ limit: 4 }, { key: "event.data.recordId", limit: 1 }],
      triggers: [
        calcomConnectionSetupRequestedEvent,
        cron(setupCalcomConnectionSchedule),
      ],
    },
    async ({ event, step }) => {
      if (!runtime.available) return { available: false };
      if (event.name === calcomConnectionSetupRequestedEventName) {
        const parsed = calcomConnectionSetupRequestedEnvelopeSchema.safeParse(
          event.data,
        );
        if (!parsed.success)
          throw new NonRetriableError("calcom_setup_event_invalid");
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
