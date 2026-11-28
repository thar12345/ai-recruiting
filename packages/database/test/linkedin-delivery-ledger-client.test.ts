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
const cases: readonly Readonly<{
  name: string;
  invoke: (db: Database) => Promise<unknown>;
  result: unknown;
  sql: string;
}>[] = [
  {
    name: "participation",
    invoke: (db) =>
      db.ensureLinkedInStageParticipation({
        enrollmentId: id,
        stageId: id,
        correlationId: id,
      }),
    result: { outcome: "not_found" },
    sql: "ensure_linkedin_stage_participation",
  },
  {
    name: "subject",
    invoke: (db) =>
      db.ensureLinkedInDeliveryEffectSubject({
        operation: "import",
        stageId: id,
        participationIds: [id],
        correlationId: id,
      }),
    result: { outcome: "not_ready" },
    sql: "ensure_linkedin_delivery_effect_subject",
  },
  {
    name: "evidence",
    invoke: (db) =>
      db.recordLinkedInDeliveryEffectEvidence({
        subjectId: id,
        expectedRevision: 0,
        evidence: { kind: "dispatch_risk", observedAt: "2026-11-22T12:00:00Z" },
      }),
    result: { outcome: "stale", revision: null },
    sql: "record_linkedin_delivery_effect_evidence",
  },
  {
    name: "inventory",
    invoke: (db) =>
      db.loadLinkedInDeliveryControlTargets({ roleId: id, enrollmentId: null }),
    result: { outcome: "incomplete" },
    sql: "load_linkedin_delivery_control_targets",
  },
];
describe("LinkedIn delivery bookkeeping worker database boundary", () => {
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
