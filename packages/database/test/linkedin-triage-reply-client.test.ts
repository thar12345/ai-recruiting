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
const actor = { actorAuthUserId: id, actorMemberId: id };
const fence = { sendId: id, claimToken: id, claimGeneration: 1 };
const url =
  "postgresql://provena_login:synthetic@127.0.0.1:54322/postgres?sslmode=disable";
type Case = Readonly<{
  name: string;
  invoke: (db: Database) => Promise<unknown>;
  result: unknown;
  sql: string;
}>;
const webCases: readonly Case[] = [
  {
    name: "state",
    invoke: (db) =>
      db.loadLinkedInTriageReplyState({ actor, conversationId: id }),
    result: { outcome: "not_found" },
    sql: "load_linkedin_triage_reply_state",
  },
  {
    name: "request",
    invoke: (db) =>
      db.requestLinkedInTriageReply({
        actor,
        bodyText: "Thanks",
        conversationId: id,
        correlationId: id,
        expectedLatestMessageId: id,
        expectedLockVersion: 0,
        idempotencyKey: id,
        replyEnabled: false,
      }),
    result: { outcome: "reply_disabled" },
    sql: "request_linkedin_triage_reply",
  },
];
const workerCases: readonly Case[] = [
  {
    name: "claim",
    invoke: (db) =>
      db.claimLinkedInTriageReply({
        sendId: id,
        claimToken: id,
        leaseSeconds: 120,
      }),
    result: { outcome: "stale" },
    sql: "claim_linkedin_triage_reply",
  },
  {
    name: "mark",
    invoke: (db) =>
      db.markLinkedInTriageReplyDispatching(fence, "a".repeat(64)),
    result: { outcome: "dispatching" },
    sql: "mark_linkedin_triage_reply_dispatching",
  },
  {
    name: "record",
    invoke: (db) =>
      db.recordLinkedInTriageReplyResult(fence, { kind: "accepted" }),
    result: { outcome: "stale" },
    sql: "record_linkedin_triage_reply_result",
  },
  {
    name: "expedite",
    invoke: (db) => db.expediteLinkedInReplyPoll({ sendId: id }),
    result: { outcome: "not_found" },
    sql: "expedite_linkedin_reply_poll",
  },
  {
    name: "sweep",
    invoke: (db) => db.sweepLinkedInTriageReplies({ limit: 10 }),
    result: {
      outcome: "swept",
      counts: { requeued: 0, lapsedUnknown: 0, unresolved: 0, echoOverdue: 0 },
    },
    sql: "sweep_linkedin_triage_replies",
  },
  {
    name: "due",
    invoke: (db) => db.listLinkedInTriageRepliesDue({ limit: 10 }),
    result: { outcome: "listed", sends: [] },
    sql: "list_linkedin_triage_replies_due",
  },
];

describe("LinkedIn Triage reply database boundary", () => {
  beforeEach(() => {
    prisma.query.mockReset();
    prisma.disconnect.mockReset().mockResolvedValue(undefined);
  });
  for (const [runtime, cases, refused] of [
    ["web", webCases, ["worker", "web-readiness", "worker-readiness"]],
    ["worker", workerCases, ["web", "web-readiness", "worker-readiness"]],
  ] as const) {
    it.each(cases)(
      `$name reaches only its protected RPC from the ${runtime} runtime`,
      async ({ invoke, result, sql }) => {
        prisma.query.mockResolvedValue([{ result }]);
        const db = createDatabase(url, { runtime });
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
      `$name refuses every other runtime before SQL`,
      async ({ invoke }) => {
        for (const other of refused as readonly DatabaseRuntime[]) {
          const db = createDatabase(url, { runtime: other });
          await expect(invoke(db)).rejects.toBeInstanceOf(RuntimeDatabaseError);
          await db.close();
        }
        expect(prisma.query).not.toHaveBeenCalled();
      },
    );
  }
});
