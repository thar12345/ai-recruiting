import { beforeEach, describe, expect, it, vi } from "vitest";
const prisma = vi.hoisted(() => ({ query: vi.fn(), disconnect: vi.fn() }));
vi.mock("@prisma/adapter-pg", () => ({ PrismaPg: class {} }));
vi.mock("../src/generated/prisma/client.ts", () => ({
  Prisma: { TransactionIsolationLevel: { ReadCommitted: "ReadCommitted" } },
  PrismaClient: class {
    readonly $queryRaw = prisma.query;
    readonly $disconnect = prisma.disconnect;
  },
}));
import {
  createDatabase,
  RuntimeDatabaseError,
  type Database,
  type DatabaseRuntime,
} from "../src/client.ts";
const id = "00000000-0000-4000-8000-000000000001";
const fence = { pollId: id, claimToken: id, generation: 1 };
const url =
  "postgresql://provena_worker_login:synthetic@127.0.0.1:54322/postgres?sslmode=disable";
const cases: readonly Readonly<{
  name: string;
  invoke: (db: Database) => Promise<unknown>;
  result: unknown;
  sql: string;
}>[] = [
  {
    name: "claim",
    invoke: (db) => db.claimLinkedInInboxPoll({ providerWorkspaceId: "123" }),
    result: { outcome: "unavailable" },
    sql: "claim_linkedin_inbox_poll",
  },
  {
    name: "discovery",
    invoke: (db) =>
      db.settleLinkedInInboxDiscovery({
        ...fence,
        result: {
          outcome: "observed",
          conversations: [],
          nextCursor: null,
          reportedTotalCount: 0,
          timeBounds: "advisory",
          absenceProof: false,
        },
      }),
    result: { outcome: "stale", observationsCreated: 0, messagesCreated: 0 },
    sql: "settle_linkedin_inbox_discovery",
  },
  {
    name: "thread",
    invoke: (db) =>
      db.settleLinkedInInboxThread({
        ...fence,
        conversation: {
          conversationId: "thread",
          senderAccountId: "456",
          profileUrl: "https://www.linkedin.com/in/synthetic-fixture/",
          lastMessageAt: null,
          reportedTotalMessages: 0,
        },
        messages: [],
        sourceMessageCount: 0,
        excludedBeforeBoundaryCount: 0,
        boundaryAmbiguousCount: 0,
        historyCoverage: "reported_count_matches",
      }),
    result: { outcome: "stale", observationsCreated: 0, messagesCreated: 0 },
    sql: "settle_linkedin_inbox_thread",
  },
  {
    name: "failure",
    invoke: (db) =>
      db.failLinkedInInboxPoll({ ...fence, errorCode: "read_failed" }),
    result: "stale",
    sql: "fail_linkedin_inbox_poll",
  },
  {
    name: "retention",
    invoke: (db) => db.redactLinkedInInboxObservations({ limit: 100 }),
    result: 0,
    sql: "redact_linkedin_inbox_observations",
  },
  {
    name: "reduction",
    invoke: (db) => db.reduceLinkedInInboundObservation({ correlationId: id }),
    result: { outcome: "idle" },
    sql: "reduce_linkedin_inbound_observation",
  },
];
describe("LinkedIn inbox worker database boundary", () => {
  beforeEach(() => {
    prisma.query.mockReset();
    prisma.disconnect.mockReset().mockResolvedValue(undefined);
  });
  it.each(cases)(
    "$name reaches only its protected RPC and refuses a closed handle",
    async ({ invoke, result, sql }) => {
      prisma.query.mockResolvedValue([{ result }]);
      const db = createDatabase(url, { runtime: "worker" });
      expect(prisma.query).not.toHaveBeenCalled();
      await expect(invoke(db)).resolves.toEqual(result);
      expect(prisma.query).toHaveBeenCalledTimes(1);
      expect(prisma.query.mock.calls[0]?.[0].join(" ")).toContain(
        `private.${sql}(`,
      );
      await db.close();
      await expect(invoke(db)).rejects.toBeInstanceOf(RuntimeDatabaseError);
      expect(prisma.query).toHaveBeenCalledTimes(1);
    },
  );
  it.each(cases)(
    "$name refuses web and readiness runtimes before SQL",
    async ({ invoke }) => {
      const runtimes: readonly DatabaseRuntime[] = [
        "web",
        "web-readiness",
        "worker-readiness",
      ];
      for (const runtime of runtimes) {
        const db = createDatabase(url, { runtime });
        await expect(invoke(db)).rejects.toBeInstanceOf(RuntimeDatabaseError);
        await db.close();
      }
      expect(prisma.query).not.toHaveBeenCalled();
    },
  );
});
