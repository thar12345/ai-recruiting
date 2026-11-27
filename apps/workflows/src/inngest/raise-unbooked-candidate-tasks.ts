import type { UnbookedCandidateSweepStore } from "@provena/application";
import { cron, type Inngest } from "inngest";

export const unbookedCandidateTasksSchedule = "23 * * * *";
export const unbookedCandidateTasksBatchSize = 100;
/** Bounds one run; anything left is raised by the next hourly run. */
export const unbookedCandidateTasksMaxBatches = 5;

/**
 * The stored policy decides who is due: introduced three or more business
 * days ago in the Role's time zone, no kept booking, and a connected hiring
 * manager. It also closes tasks whose candidate booked or moved on.
 */
export function createRaiseUnbookedCandidateTasks(
  inngest: Inngest,
  database: UnbookedCandidateSweepStore,
  now: () => Date = () => new Date(),
) {
  return inngest.createFunction(
    {
      id: "raise-unbooked-candidate-tasks-v1",
      name: "Raise unbooked candidate tasks",
      concurrency: 1,
      retries: 3,
      triggers: [cron(unbookedCandidateTasksSchedule)],
    },
    async ({ step }) => {
      let raisedCount = 0;
      let closedCount = 0;
      for (let batch = 1; batch <= unbookedCandidateTasksMaxBatches; batch++) {
        const result = await step.run(
          `raise-unbooked-candidate-tasks-${batch}`,
          () =>
            database.raiseUnbookedCandidateTasks({
              now: now(),
              limit: unbookedCandidateTasksBatchSize,
            }),
        );
        raisedCount += result.raisedCount;
        closedCount += result.closedCount;
        if (result.raisedCount < unbookedCandidateTasksBatchSize) break;
      }
      return { outcome: "completed" as const, raisedCount, closedCount };
    },
  );
}
