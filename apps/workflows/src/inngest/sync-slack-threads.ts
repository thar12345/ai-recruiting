import {
  syncSlackThreads,
  type SlackDecisionCardPorts,
} from "@provena/application";
import { cron, RetryAfterError, type Inngest } from "inngest";
import { randomUUID } from "node:crypto";
export const slackThreadSyncSchedule = "*/10 * * * *";
export function createSyncSlackThreads(
  inngest: Inngest,
  ports: SlackDecisionCardPorts,
) {
  return inngest.createFunction(
    {
      id: "sync-slack-threads-v1",
      name: "Sync Slack threads",
      retries: 5,
      concurrency: 1,
      triggers: [cron(slackThreadSyncSchedule)],
    },
    async ({ event, step }) => {
      if (!ports.enabled) return { outcome: "disabled" as const };
      // The same event ID identifies every retry; only opaque IDs and counts persist.
      const sweepId = event.id;
      if (!sweepId) throw new Error("slack_sync_event_id_missing");
      return step.run("sync-slack-threads", async () => {
        let result;
        try {
          result = await syncSlackThreads(ports, {
            sweepId,
            correlationId: randomUUID(),
            now: ports.now(),
            limit: 100,
          });
        } catch {
          throw new Error("slack_thread_sync_failed");
        }
        if (result.outcome === "retry")
          throw new RetryAfterError(
            "slack_thread_sync_retry",
            `${Math.max(60, result.retryAfterSeconds)}s`,
          );
        return result;
      });
    },
  );
}
