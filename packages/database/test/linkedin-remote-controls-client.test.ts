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
const url =
  "postgresql://provena_worker_login:synthetic@127.0.0.1:54322/postgres?sslmode=disable";
const actor = { actorMemberId: id, actorAuthUserId: id };
const scope = { companyId: id, roleId: id };
const fence = { executionId: id, claimToken: id, claimGeneration: 1 };
const cases: readonly Readonly<{
  name: string;
  runtime: "web" | "worker";
  invoke: (db: Database) => Promise<unknown>;
  result: unknown;
  sql: string;
}>[] = [
  {
    name: "claim",
    runtime: "worker",
    invoke: (db) =>
      db.claimLinkedInControlExecutions({
        limit: 1,
        claimToken: id,
        leaseSeconds: 300,
      }),
    result: { outcome: "incomplete" },
    sql: "claim_linkedin_control_executions",
  },
  {
    name: "dispatching",
    runtime: "worker",
    invoke: (db) => db.markLinkedInControlDispatching(fence),
    result: { outcome: "stale" },
    sql: "mark_linkedin_control_dispatching",
  },
  {
    name: "record",
    runtime: "worker",
    invoke: (db) =>
      db.recordLinkedInControlResult(fence, { kind: "acknowledged" }),
    result: { outcome: "stale" },
    sql: "record_linkedin_control_result",
  },
  {
    name: "draft",
    runtime: "worker",
    invoke: (db) => db.recordLinkedInControlDraftInactive(fence),
    result: { outcome: "stale" },
    sql: "record_linkedin_control_draft_inactive",
  },
  {
    name: "specification",
    runtime: "worker",
    invoke: (db) => db.loadLinkedInControlSpecification(fence),
    result: { outcome: "stale" },
    sql: "load_linkedin_control_specification",
  },
  {
    name: "executions",
    runtime: "web",
    invoke: (db) => db.loadLinkedInControlExecutions(actor, scope),
    result: { outcome: "not_found" },
    sql: "load_linkedin_control_executions",
  },
  {
    name: "resume",
    runtime: "web",
    invoke: (db) =>
      db.resumeLinkedInRole(actor, {
        ...scope,
        expectedGeneration: 2,
        reviewFingerprint: "a".repeat(64),
        idempotencyKey: id,
        correlationId: id,
      }),
    result: { outcome: "controls_in_flight" },
    sql: "resume_linkedin_role",
  },
];
describe("LinkedIn remote control runtime boundaries", () => {
  beforeEach(() => {
    prisma.query.mockReset();
    prisma.disconnect.mockReset().mockResolvedValue(undefined);
  });
  it.each(cases)(
    "$name reaches only its protected RPC and refuses a closed handle",
    async ({ invoke, result, sql, runtime }) => {
      prisma.query.mockResolvedValue([{ result }]);
      const db = createDatabase(url, { runtime });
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
    async ({ invoke, runtime }) => {
      const runtimes: readonly DatabaseRuntime[] = [
        runtime === "web" ? "worker" : "web",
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
