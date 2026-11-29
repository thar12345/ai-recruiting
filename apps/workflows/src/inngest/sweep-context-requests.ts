import {
  sweepContextRequests,
  type ClientContextRequestPort,
} from "@provena/application";
import { randomUUID } from "node:crypto";
import { cron, type Inngest } from "inngest";

export const contextRequestSweepSchedule = "*/5 * * * *";
export const contextRequestSweepBatchSize = 200;

/**
 * Records expired and cancelled context requests and queues the first request of every connected
 * Company and Role that has none, which catches Roles made by the current screens or by chat. One
 * sweep runs at a time, and a failed sweep retries: each door re-reads its own rows, so the next tick
 * covers whatever a sweep left. The step output holds counts and a flag, never an identifier. It runs
 * only while MCP Connect is on, because no connection can be served otherwise.
 */
export function createSweepContextRequests(
  inngest: Inngest,
  database: Pick<ClientContextRequestPort, "sweepContextRequests">,
  enabled: boolean,
  newCorrelationId: () => string = randomUUID,
) {
  return inngest.createFunction(
    {
      id: "sweep-context-requests-v1",
      name: "Sweep context requests",
      concurrency: 1,
      retries: 3,
      triggers: [cron(contextRequestSweepSchedule)],
    },
    async ({ step }) => {
      if (!enabled) {
        return {
          outcome: "disabled" as const,
          queuedCount: 0,
          expiredCount: 0,
          cancelledCount: 0,
        };
      }
      return step.run("sweep-context-requests", async () => {
        const result = await sweepContextRequests(database, {
          limit: contextRequestSweepBatchSize,
          correlationId: newCorrelationId(),
        });
        if (result.outcome !== "swept")
          throw new Error("The context request sweep was refused.");
        return {
          outcome: "swept" as const,
          queuedCount: result.queuedCount,
          expiredCount: result.expiredCount,
          cancelledCount: result.cancelledCount,
          hasMore: result.hasMore,
        };
      });
    },
  );
}
