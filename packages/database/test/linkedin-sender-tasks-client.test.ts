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
  "postgresql://provena_web_login:synthetic@127.0.0.1:54322/postgres?sslmode=disable";
const actor = { actorMemberId: id, actorAuthUserId: id };
const task = { ...actor, taskId: id, idempotencyKey: id, correlationId: id };
const cases: readonly Readonly<{
  name: string;
  invoke: (db: Database) => Promise<unknown>;
  result: unknown;
  sql: string;
}>[] = [
  {
    name: "load tasks",
    invoke: (db) => db.loadLinkedInSenderTasks({ ...actor, limit: 100 }),
    result: { outcome: "actor_forbidden" },
    sql: "load_linkedin_sender_tasks",
  },
  {
    name: "count tasks",
    invoke: (db) => db.countOpenLinkedInSenderTasks(actor),
    result: { outcome: "loaded", count: 1 },
    sql: "count_open_linkedin_sender_tasks",
  },
  {
    name: "dismiss",
    invoke: (db) => db.dismissLinkedInSenderTask(task),
    result: { outcome: "not_found" },
    sql: "dismiss_linkedin_sender_task",
  },
  {
    name: "restore",
    invoke: (db) => db.restoreLinkedInSenderTask(task),
    result: { outcome: "work_completed" },
    sql: "restore_linkedin_sender_task",
  },
  {
    name: "company incidents",
    invoke: (db) =>
      db.loadCompanyLinkedInSenderIncidents(actor, { companyId: id }),
    result: { outcome: "not_found" },
    sql: "load_company_linkedin_sender_incidents",
  },
  {
    name: "role incident",
    invoke: (db) => db.loadRoleLinkedInSenderIncident(actor, { roleId: id }),
    result: { outcome: "actor_forbidden" },
    sql: "load_role_linkedin_sender_incident",
  },
  {
    name: "owner change",
    invoke: (db) =>
      db.changeLinkedInSenderIncidentOwner(actor, {
        incidentId: id,
        targetMemberId: id,
        expectedOwnerLockVersion: 0,
        idempotencyKey: id,
        correlationId: id,
      }),
    result: { outcome: "target_ineligible" },
    sql: "change_linkedin_sender_incident_owner",
  },
];
describe("LinkedIn sender task runtime boundaries", () => {
  beforeEach(() => {
    prisma.query.mockReset();
    prisma.disconnect.mockReset().mockResolvedValue(undefined);
  });
  it.each(cases)(
    "$name reaches only its protected RPC and refuses a closed handle",
    async ({ invoke, result, sql }) => {
      prisma.query.mockResolvedValue([{ result }]);
      const db = createDatabase(url, { runtime: "web" });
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
    "$name refuses worker and readiness runtimes before SQL",
    async ({ invoke }) => {
      const runtimes: readonly DatabaseRuntime[] = [
        "worker",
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
