import { describe, expect, it, vi } from "vitest";

import {
  a2DispatchableOutboxEventTypes,
  createOutboxRepository,
  type OutboxQueryExecutor,
} from "../src/outbox-repository.js";

const now = new Date("2026-09-02T12:00:00.000Z");
const eventId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const claimToken = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

describe("A2 outbox repository", () => {
  it("claims only the transcript analyzer event allowlist", async () => {
    const execute = vi.fn<OutboxQueryExecutor>().mockResolvedValue([
      {
        attemptCount: 0,
        claimToken,
        eventType: a2DispatchableOutboxEventTypes[0],
        firstEligibleAt: now,
        id: eventId,
        leaseExpiresAt: new Date("2026-09-02T12:05:00.000Z"),
        payload: { schemaVersion: 1 },
        payloadSchemaVersion: 1,
      },
    ]);
    await expect(
      createOutboxRepository(execute).claim({
        batchSize: 50,
        claimToken,
        leaseSeconds: 300,
        now,
        workerId: "inngest:synthetic-run",
      }),
    ).resolves.toHaveLength(1);
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      50,
      300,
      "inngest:synthetic-run",
      claimToken,
      [...a2DispatchableOutboxEventTypes],
    ]);
  });

  it("rejects an Engineer B event even if SQL unexpectedly returns it", async () => {
    const execute = vi.fn<OutboxQueryExecutor>().mockResolvedValue([
      {
        attemptCount: 0,
        claimToken,
        eventType: "role_sending.setup_requested",
        firstEligibleAt: now,
        id: eventId,
        leaseExpiresAt: new Date("2026-09-02T12:05:00.000Z"),
        payload: { schemaVersion: 1 },
        payloadSchemaVersion: 1,
      },
    ]);
    await expect(
      createOutboxRepository(execute).claim({
        batchSize: 50,
        claimToken,
        leaseSeconds: 300,
        now,
        workerId: "inngest:synthetic-run",
      }),
    ).rejects.toThrow("Outbox database unavailable.");
  });
});
