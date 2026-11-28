import { randomUUID } from "node:crypto";
import { cron, type Inngest } from "inngest";
import {
  linkedInControlMaximumExecutionsPerRun,
  processLinkedInControlExecutions,
  type LinkedInRemoteControlProcessorPorts,
} from "@provena/application";

const controlBudgetMilliseconds = 180_000;

/** Executes durable negative-control intents (stop lead, pause campaign) and
 * their readback. The intents are already committed, so a cron sweep is the
 * only trigger and no outbox event exists. One private step keeps claims,
 * profile URLs, member ids and copy out of run history; only execution ids and
 * outcome codes leave it. Zero retries: every outcome, including an ambiguous
 * dispatch, is recorded durably and the next sweep resumes from PostgreSQL.
 * Concurrency 1 keeps a single claimant per sweep. This worker never resumes a
 * Role or starts a campaign. */
export function createProcessLinkedInControls(
  inngest: Inngest,
  ports: Readonly<{
    store: LinkedInRemoteControlProcessorPorts["store"];
    provider: LinkedInRemoteControlProcessorPorts["provider"] | null;
    workspaceId: string | null;
  }>,
  dependencies: Readonly<{ now: () => Date }> = { now: () => new Date() },
) {
  return inngest.createFunction(
    {
      id: "process-linkedin-controls-v1",
      name: "Process LinkedIn negative controls",
      retries: 0,
      concurrency: 1,
      throttle: { limit: 5, period: "1m" },
      triggers: [cron("* * * * *")],
    },
    async ({ step }) =>
      step.run("process-linkedin-controls", async () => {
        if (ports.provider === null || ports.workspaceId === null)
          return { outcome: "disabled" as const, executions: [] };
        try {
          const result = await processLinkedInControlExecutions(
            {
              store: ports.store,
              provider: ports.provider,
              workspaceId: ports.workspaceId,
            },
            {
              limit: linkedInControlMaximumExecutionsPerRun,
              claimToken: randomUUID(),
              correlationId: randomUUID(),
            },
            {
              now: dependencies.now,
              deadline: new Date(
                dependencies.now().getTime() + controlBudgetMilliseconds,
              ),
            },
          );
          if (result.outcome !== "processed")
            return { outcome: result.outcome, executions: [] };
          return {
            outcome: "processed" as const,
            executions: result.executions.map((execution) => ({
              executionId: execution.executionId,
              outcome: execution.outcome,
            })),
          };
        } catch {
          throw new Error("linkedin_control_processing_failed");
        }
      }),
  );
}
