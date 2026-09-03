import { describe, expect, it, vi } from "vitest";

import {
  createCompanyBrainOutboxRepository,
  type CompanyBrainOutboxQueryExecutor,
} from "../src/company-brain-outbox-repository.js";
import { companyBrainOutboxEventType } from "@provena/application";

const now = new Date("2026-09-02T12:00:00.000Z");
const eventId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const claimToken = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

describe("Company Brain outbox repository", () => {
  it("uses a no-list singleton claim function", async () => {
    const execute = vi.fn<CompanyBrainOutboxQueryExecutor>().mockResolvedValue([
      {
        attemptCount: 0,
        claimToken,
        eventType: companyBrainOutboxEventType,
        firstEligibleAt: now,
        id: eventId,
        leaseExpiresAt: new Date("2026-09-02T12:05:00.000Z"),
        payload: { schemaVersion: 1 },
        payloadSchemaVersion: 1,
      },
    ]);
    await expect(
      createCompanyBrainOutboxRepository(execute).claimCompanyBrainOutboxEvents(
        {
          batchSize: 50,
          claimToken,
          leaseSeconds: 300,
          now,
          workerId: "inngest:synthetic-run",
        },
      ),
    ).resolves.toHaveLength(1);
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      50,
      300,
      "inngest:synthetic-run",
      claimToken,
    ]);
    const claimSql = execute.mock.calls[0]?.[0].join("?");
    expect(claimSql).toContain("?::pg_catalog.int4");
    expect(claimSql).not.toContain("pg_catalog.integer");
  });

  it("rejects an A2 event returned by SQL", async () => {
    const execute = vi.fn().mockResolvedValue([
      {
        attemptCount: 0,
        claimToken,
        eventType: "provena/role-brain.generate.requested.v1",
        firstEligibleAt: now,
        id: eventId,
        leaseExpiresAt: new Date("2026-09-02T12:05:00.000Z"),
        payload: { schemaVersion: 1 },
        payloadSchemaVersion: 1,
      },
    ]);
    await expect(
      createCompanyBrainOutboxRepository(execute).claimCompanyBrainOutboxEvents(
        {
          batchSize: 50,
          claimToken,
          leaseSeconds: 300,
          now,
          workerId: "inngest:synthetic-run",
        },
      ),
    ).rejects.toThrow("Company Brain outbox database unavailable.");
  });
});
