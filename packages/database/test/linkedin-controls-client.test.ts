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
const cases: readonly Readonly<{
  name: string;
  runtime: "web" | "worker";
  invoke: (db: Database) => Promise<unknown>;
  result: unknown;
  sql: string;
}>[] = [
  {
    name: "state",
    runtime: "web",
    invoke: (db) => db.loadLinkedInControlState(actor, scope),
    result: { outcome: "not_found" },
    sql: "load_linkedin_control_state",
  },
  {
    name: "pause",
    runtime: "web",
    invoke: (db) =>
      db.pauseLinkedInRole(actor, {
        ...scope,
        expectedGeneration: 1,
        idempotencyKey: id,
        correlationId: id,
      }),
    result: { outcome: "incomplete" },
    sql: "pause_linkedin_role",
  },
  {
    name: "stop",
    runtime: "web",
    invoke: (db) =>
      db.stopLinkedInEnrollment(actor, {
        ...scope,
        enrollmentId: id,
        expectedStatus: "pending",
        idempotencyKey: id,
        correlationId: id,
      }),
    result: { outcome: "incomplete" },
    sql: "stop_linkedin_enrollment",
  },
  {
    name: "intents",
    runtime: "worker",
    invoke: (db) =>
      db.loadLinkedInControlIntents({ ...scope, enrollmentId: null }),
    result: { outcome: "incomplete" },
    sql: "load_linkedin_control_intents",
  },
];
describe("LinkedIn control runtime boundaries", () => {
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
