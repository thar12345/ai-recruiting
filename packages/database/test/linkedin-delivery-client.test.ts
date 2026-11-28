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
const fence = { dispatchId: id, claimToken: id, claimGeneration: 1 };
const observationFence = {
  observationId: id,
  claimToken: id,
  claimGeneration: 1,
};
const cases: readonly Readonly<{
  name: string;
  invoke: (db: Database) => Promise<unknown>;
  result: unknown;
  sql: string;
}>[] = [
  {
    name: "claim",
    invoke: (db) =>
      db.claimLinkedInDeliverySlots({
        limit: 1,
        claimToken: id,
        leaseSeconds: 120,
        credentialSha256: "a".repeat(64),
      }),
    result: { outcome: "incomplete" },
    sql: "claim_linkedin_delivery_slots",
  },
  {
    name: "admit",
    invoke: (db) => db.admitLinkedInDeliveryEffect(fence, { subjectId: id }),
    result: { outcome: "stale" },
    sql: "admit_linkedin_delivery_effect",
  },
  {
    name: "mark",
    invoke: (db) =>
      db.markLinkedInDeliveryDispatching(fence, {
        subjectId: id,
        credentialSha256: "c".repeat(64),
      }),
    result: { outcome: "stale" },
    sql: "mark_linkedin_delivery_dispatching",
  },
  {
    name: "record",
    invoke: (db) =>
      db.recordLinkedInDeliveryResult(fence, { kind: "rate_limited" }),
    result: { outcome: "stale" },
    sql: "record_linkedin_delivery_result",
  },
  {
    name: "observations",
    invoke: (db) =>
      db.claimLinkedInDeliveryObservations({
        limit: 1,
        claimToken: id,
        leaseSeconds: 120,
      }),
    result: { outcome: "claimed", claims: [] },
    sql: "claim_linkedin_delivery_observations",
  },
  {
    name: "settle",
    invoke: (db) =>
      db.settleLinkedInDeliveryObservation(observationFence, {
        kind: "not_visible",
      }),
    result: { outcome: "settled" },
    sql: "settle_linkedin_delivery_observation",
  },
];
describe("LinkedIn delivery runtime boundaries", () => {
  beforeEach(() => {
    prisma.query.mockReset();
    prisma.disconnect.mockReset().mockResolvedValue(undefined);
  });
  it.each(cases)(
    "$name reaches only its worker RPC and refuses a closed handle",
    async ({ invoke, result, sql }) => {
      prisma.query.mockResolvedValue([{ result }]);
      const db = createDatabase(url, { runtime: "worker" });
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
