import { randomUUID } from "node:crypto";
import { cron, type Inngest } from "inngest";
import {
  pollLinkedInInboxOnce,
  reduceLinkedInInboundObservations,
  type HeyReachInboxPort,
  type LinkedInInboundReducerStore,
  type LinkedInInboxStore,
} from "@provena/application";

const reductionLimit = 25;
const reductionBudgetMilliseconds = 30_000;

/** Reduction, polling and redaction run in private steps. A failed step
 * returns an opaque `failed` outcome so the other steps still run; the run
 * fails only after every step has had its turn. Reduction ignores the
 * provider gate, like redaction: an observation persisted before the gate
 * closed must still be captured, held or quarantined. Durable read
 * admission, page fences and one transaction per reduced observation make
 * the next cron safe after a crash; zero automatic retries keep provider
 * outages bounded. */
export function createPollLinkedInInbox(
  inngest: Inngest,
  ports: Readonly<{
    store: LinkedInInboxStore & LinkedInInboundReducerStore;
    provider: HeyReachInboxPort | null;
    workspaceId: string | null;
  }>,
  dependencies: Readonly<{ now: () => Date }> = { now: () => new Date() },
) {
  const reduce = async () => {
    try {
      const counts = await reduceLinkedInInboundObservations(
        ports.store,
        { correlationId: randomUUID(), limit: reductionLimit },
        {
          now: dependencies.now,
          deadline: new Date(
            dependencies.now().getTime() + reductionBudgetMilliseconds,
          ),
        },
      );
      return { outcome: "reduced" as const, ...counts };
    } catch {
      return { outcome: "failed" as const };
    }
  };
  return inngest.createFunction(
    {
      id: "poll-linkedin-inbox-v1",
      name: "Poll managed LinkedIn conversations",
      retries: 0,
      concurrency: 1,
      throttle: { limit: 5, period: "1m" },
      triggers: [cron("* * * * *")],
    },
    async ({ step }) => {
      const before = await step.run(
        "reduce-linkedin-inbound-before-poll",
        reduce,
      );
      const poll = await step.run("poll-scoped-linkedin-inbox", async () => {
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
          return { outcome: "failed" as const };
        }
      });
      const after = await step.run(
        "reduce-linkedin-inbound-after-poll",
        reduce,
      );
      if (poll.outcome === "failed")
        throw new Error("linkedin_inbox_poll_failed");
      if (
        before.outcome === "failed" ||
        after.outcome === "failed" ||
        before.invalidRequests > 0 ||
        after.invalidRequests > 0
      )
        throw new Error("linkedin_inbound_reduction_failed");
      return { ...poll, reduction: { before, after } };
    },
  );
}
