import { randomUUID } from "node:crypto";
import { cron, type Inngest } from "inngest";
import {
  pollLinkedInInboxOnce,
  type HeyReachInboxPort,
  type LinkedInInboxStore,
} from "@provena/application";

/** One private step contains scoped claims and protected observations. Durable
 * read admission and page fences make the next cron safe after a crash; zero
 * automatic retries keep provider outages bounded. */
export function createPollLinkedInInbox(
  inngest: Inngest,
  ports: Readonly<{
    store: LinkedInInboxStore;
    provider: HeyReachInboxPort | null;
    workspaceId: string | null;
  }>,
  dependencies: Readonly<{ now: () => Date }> = { now: () => new Date() },
) {
  return inngest.createFunction(
    {
      id: "poll-linkedin-inbox-v1",
      name: "Poll managed LinkedIn conversations",
      retries: 0,
      concurrency: 1,
      throttle: { limit: 5, period: "1m" },
      triggers: [cron("* * * * *")],
    },
    async ({ step }) =>
      step.run("poll-scoped-linkedin-inbox", async () => {
        try {
          const deadline = new Date(dependencies.now().getTime() + 180_000);
          const redacted = await ports.store.redactLinkedInInboxObservations({
            limit: 100,
          });
          const counts = {
            polls: 0,
            held: 0,
            unavailable: 0,
            stale: 0,
            observationsCreated: 0,
            messagesCreated: 0,
            redacted,
          };
          if (ports.provider === null || ports.workspaceId === null)
            return { outcome: "disabled" as const, ...counts };
          const correlationId = randomUUID();
          for (let index = 0; index < 10; index++) {
            if (dependencies.now().getTime() >= deadline.getTime()) break;
            const result = await pollLinkedInInboxOnce(
              { store: ports.store, provider: ports.provider },
              { workspaceId: ports.workspaceId, correlationId },
              { now: dependencies.now, deadline },
            );
            if (result.outcome === "idle") break;
            counts.polls++;
            if (result.outcome === "held") counts.held++;
            if (result.outcome === "stale") counts.stale++;
            if (result.outcome === "unavailable") counts.unavailable++;
            counts.observationsCreated += result.observationsCreated;
            counts.messagesCreated += result.messagesCreated;
          }
          return { outcome: "processed" as const, ...counts };
        } catch {
          throw new Error("linkedin_inbox_poll_failed");
        }
      }),
  );
}
