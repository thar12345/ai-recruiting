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
} from "../src/client.js";

const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const request = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const token = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const url =
  "postgresql://provena_web_login:test-only@127.0.0.1:54322/postgres?sslmode=disable";
const metadata = {
  creditsUsed: null,
  requestId: null,
  retryAfterMs: null,
  rateRemaining: null,
};
const fence = { attemptId: id, expectedGeneration: 0, claimToken: token };
const delivery = {
  target: {
    kind: "parent" as const,
    batchId: id,
    generation: 0,
    requestOutboxId: request,
  },
  expectedDeliveryOrdinal: 0,
  correlationId: token,
};
type Case = Readonly<{
  name: string;
  invoke: (db: Database) => Promise<unknown>;
  result: unknown;
  sql: string;
  runtime: "web" | "worker";
}>;
const cases: readonly Case[] = [
  {
    name: "connection read",
    invoke: (db) =>
      db.loadEnrichmentConnectionSummary({
        actorMemberId: id,
        actorAuthUserId: token,
      }),
    result: null,
    sql: "load_enrichment_connection_summary",
    runtime: "web",
  },
  {
    name: "discovery reserve",
    invoke: (db) =>
      db.reserveEnrichmentDiscoveryProbe({
        probeToken: token,
        correlationId: id,
        requestedAt: "2026-09-07T10:00:00.000Z",
      }),
    result: { outcome: "stale" },
    sql: "reserve_enrichment_discovery_probe",
    runtime: "worker",
  },
  {
    name: "discovery settle",
    invoke: (db) =>
      db.settleEnrichmentDiscoveryProbe({
        connectionId: id,
        probeToken: token,
        correlationId: request,
        observation: {
          schemaVersion: 1,
          observedAt: "2026-09-07T10:00:00.000Z",
          status: "disconnected",
          errorCode: "provider_not_configured",
          admissionProof: null,
          observedAccess: null,
          creditsRemaining: null,
          retryAfterMs: null,
          billingEvidence: null,
        },
      }),
    result: { outcome: "stale" },
    sql: "record_provider_connection_probe",
    runtime: "worker",
  },
  {
    name: "discovery billing",
    invoke: (db) =>
      db.latchEnrichmentDiscoveryBilling({
        connectionId: id,
        correlationId: request,
        discoveryStage: "credits",
        creditsUsed: 1.25,
      }),
    result: { outcome: "latched" },
    sql: "latch_enrichment_discovery_billing",
    runtime: "worker",
  },
  {
    name: "register",
    invoke: (db) =>
      db.registerEnrichmentWork({
        batchId: id,
        generation: 0,
        requestOutboxId: request,
      }),
    result: { outcome: "not_found" },
    sql: "register_enrichment_work",
    runtime: "worker",
  },
  {
    name: "claim",
    invoke: (db) =>
      db.claimEnrichmentAttempt({
        workItemId: id,
        expectedGeneration: 0,
        expectedDeliveryOrdinal: 0,
        expectedClaimToken: null,
        correlationId: token,
      }),
    result: { outcome: "not_found" },
    sql: "claim_enrichment_attempt",
    runtime: "worker",
  },
  {
    name: "complete",
    invoke: (db) =>
      db.completeEnrichmentAttempt({
        fence,
        correlationId: token,
        result: {
          outcome: "accepted",
          dispatched: true,
          metadata,
          value: {
            identityMatch: "none",
            personalObservations: [],
            discardedBusinessCount: 0,
            unrecognizedStatusCount: 0,
          },
        },
      }),
    result: { outcome: "unavailable" },
    sql: "complete_enrichment_attempt",
    runtime: "worker",
  },
  {
    name: "fail",
    invoke: (db) =>
      db.failEnrichmentAttempt({
        fence,
        correlationId: token,
        result: {
          outcome: "failed",
          dispatched: false,
          errorCode: "provider_unavailable",
          metadata,
        },
      }),
    result: { outcome: "unavailable" },
    sql: "fail_enrichment_attempt",
    runtime: "worker",
  },
  {
    name: "no-call failure",
    invoke: (db) =>
      db.failUnadmittedEnrichmentWork({
        workItemId: id,
        expectedGeneration: 0,
        expectedClaimToken: null,
        requestOutboxId: request,
        expectedDeliveryOrdinal: 0,
        errorCode: "dispatch_failed",
        correlationId: token,
      }),
    result: { outcome: "unavailable" },
    sql: "fail_unadmitted_enrichment_work",
    runtime: "worker",
  },
  {
    name: "halt",
    invoke: (db) =>
      db.haltEnrichmentBatch({
        batchId: id,
        expectedGeneration: 0,
        errorCode: "provider_discovery_billed",
        correlationId: token,
      }),
    result: { outcome: "not_found" },
    sql: "halt_enrichment_batch",
    runtime: "worker",
  },
  {
    name: "policy",
    invoke: (db) => db.currentEnrichmentPolicy(),
    result: null,
    sql: "current_enrichment_policy",
    runtime: "worker",
  },
  {
    name: "reserve",
    invoke: (db) => db.reserveEnrichmentDelivery(delivery),
    result: { outcome: "unavailable" },
    sql: "reserve_enrichment_delivery",
    runtime: "worker",
  },
  {
    name: "acknowledge",
    invoke: (db) => db.acknowledgeEnrichmentDelivery(delivery),
    result: { outcome: "stale" },
    sql: "acknowledge_enrichment_delivery",
    runtime: "worker",
  },
  {
    name: "recover",
    invoke: (db) =>
      db.recoverEnrichmentWork({
        batchLimit: 1,
        workItemLimit: 1,
        correlationId: token,
      }),
    result: {
      batchesExamined: 0,
      workItemsExamined: 0,
      parentDeliveries: [],
      childDeliveries: [],
    },
    sql: "recover_enrichment_work",
    runtime: "worker",
  },
  {
    name: "canonical intent",
    invoke: (db) =>
      db.loadEnrichmentIntent({ batchId: id, requestOutboxId: request }),
    result: { outcome: "not_found" },
    sql: "load_enrichment_intent",
    runtime: "worker",
  },
  {
    name: "bounded enumeration",
    invoke: (db) =>
      db.listEnrichmentWork({
        batchId: id,
        requestOutboxId: request,
        generation: 0,
        afterWorkItemId: null,
        limit: 5,
      }),
    result: { outcome: "not_found" },
    sql: "list_enrichment_work",
    runtime: "worker",
  },
  {
    name: "Member Retry",
    invoke: (db) =>
      db.retryEnrichmentBatch({
        actorAuthUserId: token,
        actorMemberId: request,
        batchId: id,
        expectedGeneration: 0,
        idempotencyKey: "retry-test",
        correlationId: token,
      }),
    result: { outcome: "not_found" },
    sql: "retry_enrichment_batch",
    runtime: "web",
  },
];

describe("enrichment runtime database composition", () => {
  beforeEach(() => {
    prisma.query.mockReset();
    prisma.disconnect.mockReset();
    prisma.disconnect.mockResolvedValue(undefined);
  });
  it.each(cases)(
    "$name reaches exactly its protected command on the authorized runtime",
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
    "$name refuses opposite and readiness runtimes before any SQL",
    async ({ invoke, runtime }) => {
      const forbidden: readonly DatabaseRuntime[] = [
        runtime === "worker" ? "web" : "worker",
        "web-readiness",
        "worker-readiness",
      ];
      for (const other of forbidden) {
        const db = createDatabase(url, { runtime: other });
        await expect(invoke(db)).rejects.toBeInstanceOf(RuntimeDatabaseError);
        await db.close();
      }
      expect(prisma.query).not.toHaveBeenCalled();
    },
  );
});
