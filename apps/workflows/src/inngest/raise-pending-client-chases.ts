import type { SlackThreadStore } from "@provena/application";
import { cron, type Inngest } from "inngest";

export const pendingClientChasesSchedule = "0 * * * *";
export const pendingClientChasesBatchSize = 100;

/** The stored policy owns the Eastern business-day threshold and local override. */
export function createRaisePendingClientChases(
  inngest: Inngest,
  database: Pick<SlackThreadStore, "raisePendingClientChaseTasks">,
  enabled: boolean,
  now: () => Date = () => new Date(),
) {
  return inngest.createFunction(
    {
      id: "raise-pending-client-chases-v1",
      name: "Raise pending client chases",
      concurrency: 1,
      retries: 3,
      triggers: [cron(pendingClientChasesSchedule)],
    },
    async ({ step }) => {
      if (!enabled) return { outcome: "disabled" as const, raisedCount: 0 };
      return step.run("raise-pending-client-chases", async () => {
        const result = await database.raisePendingClientChaseTasks({
          now: now(),
          limit: pendingClientChasesBatchSize,
        });
        return {
          outcome: "completed" as const,
          raisedCount: result.raisedCount,
        };
      });
    },
  );
}
