// @vitest-environment node

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type {
  OperatorAlertPort,
  OutboxDispatchPort,
  OutboxEventPublisherPort,
} from "@provena/application";

import { createOutboxDispatcher } from "./outbox-dispatcher";

const now = new Date("2026-09-02T12:00:00.000Z");
const eventId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const claimToken = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

describe("A2 outbox dispatcher", () => {
  it("publishes one committed Role Brain event from the recovery cron", async () => {
    const database: OutboxDispatchPort & OperatorAlertPort = {
      claim: vi.fn().mockResolvedValue([
        {
          attemptCount: 0,
          claimToken,
          eventType: "provena/role-brain.generate.requested.v1",
          firstEligibleAt: now,
          id: eventId,
          leaseExpiresAt: new Date(now.getTime() + 300_000),
          payload: {
            candidacyId: null,
            causationId: null,
            companyId: "00000000-0000-4000-8000-000000000401",
            correlationId: "00000000-0000-4000-8000-000000000801",
            outboxEventId: eventId,
            recordId: "00000000-0000-4000-8000-000000000803",
            roleId: "00000000-0000-4000-8000-000000000301",
            schemaVersion: 1,
          },
          payloadSchemaVersion: 1,
        },
      ]),
      markPublished: vi.fn().mockResolvedValue("finalized"),
      raise: vi.fn(),
      recordFailure: vi.fn(),
    };
    const publisher: OutboxEventPublisherPort = {
      publish: vi.fn().mockResolvedValue({
        externalEventId: eventId,
        outcome: "accepted",
      }),
    };
    const fn = createOutboxDispatcher(
      new Inngest({ id: "a2-outbox-test", isDev: true }),
      database,
      { claimToken: () => claimToken, now: () => now, publisher },
    );
    const result = await new InngestTestEngine({ function: fn }).execute({
      events: [
        { data: { cron: "*/1 * * * *" }, name: "inngest/scheduled.timer" },
      ],
    });
    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({ claimedCount: 1, publishedCount: 1 });
    expect(database.claim).toHaveBeenCalledWith(
      expect.objectContaining({
        batchSize: 50,
        eventTypes: [
          "provena/role-brain.diff.requested.v1",
          "provena/role-brain.generate.requested.v1",
        ],
        leaseSeconds: 300,
      }),
    );
  });
});
