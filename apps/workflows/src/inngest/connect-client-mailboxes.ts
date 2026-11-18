import { randomUUID } from "node:crypto";
import { cron, type Inngest } from "inngest";
import {
  processClientMailboxConnection,
  syncSendingInfrastructure,
  type SyncSendingInfrastructurePorts,
  type ClientMailboxWorkerPort,
  type ClientMailboxDisconnectPort,
  type MailboxOAuthPort,
} from "@provena/application";

/** Each attempt reloads and settles private OAuth state inside one step. SQL
 * never reclaims a consumed-status claim, so Inngest retry cannot repeat it. */
export function createConnectClientMailboxes(
  inngest: Inngest,
  repository: ClientMailboxWorkerPort,
  provider: MailboxOAuthPort,
  disconnect: ClientMailboxDisconnectPort,
  initialSync: SyncSendingInfrastructurePorts | null = null,
  available = true,
) {
  return inngest.createFunction(
    {
      id: "connect-client-mailboxes-v1",
      name: "Connect client mailboxes",
      concurrency: 1,
      retries: 0,
      triggers: [cron("* * * * *")],
    },
    async ({ step }) => {
      const connections = await step.run(
        "advance-client-mailbox-connections",
        async () => {
          if (!available) return { settled: 0 };
          let settled = 0;
          for (let i = 0; i < 10; i += 1) {
            const result = await processClientMailboxConnection(
              repository,
              provider,
              disconnect,
            );
            if (result.outcome === "idle") break;
            settled += 1;
          }
          return { settled };
        },
      );
      if (available && initialSync !== null && initialSync.provider !== null) {
        await step.run("observe-new-client-mailboxes", () =>
          syncSendingInfrastructure(
            {
              ...initialSync,
              store: {
                ...initialSync.store,
                listMailboxesForSync: (query) =>
                  initialSync.store.listMailboxesForSync({
                    ...query,
                    limit: 10,
                    onlyUnobservedClientConnections: true,
                  }),
              },
            },
            {
              batchSize: 10,
              correlationId: randomUUID(),
              deadlineMs: 120_000,
              now: () => new Date(),
              wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
            },
          ),
        );
      }
      return connections;
    },
  );
}
