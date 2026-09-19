import { cron, type Inngest } from "inngest";
import type { createScopedSendingStopRecovery } from "../lib/scoped-sending-stop";

/** Independent of day-opening/new-member queues and positive release permission.
 * Five minutes is a best-effort recovery cadence, not a provider shutdown bound. */
export function createScopedSendingStopSweep(
  inngest: Inngest,
  recovery: ReturnType<typeof createScopedSendingStopRecovery> | null,
) {
  return inngest.createFunction(
    {
      id: "recover-scoped-sending-stops-v1",
      name: "Recover scoped sending shutdown",
      concurrency: 1,
      retries: 3,
      triggers: [cron("*/5 * * * *")],
    },
    async ({ step }) =>
      recovery === null
        ? { outcome: "unavailable" }
        : step.run("recover-durable-scoped-stops", () => recovery.recover()),
  );
}
