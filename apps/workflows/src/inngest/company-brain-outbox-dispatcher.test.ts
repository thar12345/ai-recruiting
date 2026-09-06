// @vitest-environment node

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type {
  CompanyBrainOutboxDispatchPort,
  OperatorAlertPort,
  OutboxEventPublisherPort,
} from "@provena/application";

import { createCompanyBrainOutboxDispatcher } from "./company-brain-outbox-dispatcher";

const now = new Date("2026-09-02T12:00:00.000Z");
const eventId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const claimToken = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

describe("Company Brain outbox dispatcher", () => {
  it.each([
    ["manual initial retry", "10000000-0000-4000-8000-000000000001"],
    ["manual refresh retry", "10000000-0000-4000-8000-000000000002"],
    ["expired execution recovery", "10000000-0000-4000-8000-000000000003"],
    ["delayed workflow-start recovery", "10000000-0000-4000-8000-000000000004"],
  ])(
    "recovers jobs then publishes a causal %s event",
    async (_, causationId) => {
      const database: CompanyBrainOutboxDispatchPort & OperatorAlertPort = {
        claimCompanyBrainOutboxEvents: vi.fn().mockResolvedValue([
          {
            attemptCount: 0,
            claimToken,
            eventType: "provena/company-brain.generate.requested.v1",
            firstEligibleAt: now,
            id: eventId,
            leaseExpiresAt: new Date(now.getTime() + 300_000),
            payload: {
              candidacyId: null,
              causationId,
              companyId: "00000000-0000-4000-8000-000000000401",
              correlationId: "00000000-0000-4000-8000-000000000801",
              outboxEventId: eventId,
              recordId: "00000000-0000-4000-8000-000000000803",
              roleId: null,
              schemaVersion: 1,
            },
            payloadSchemaVersion: 1,
          },
        ]),
        markCompanyBrainOutboxPublished: vi.fn().mockResolvedValue("finalized"),
        raise: vi.fn(),
        failCompanyBrainOutboxEvent: vi.fn(),
        recoverCompanyBrainGenerations: vi.fn().mockResolvedValue([]),
      };
      const publisher: OutboxEventPublisherPort = {
        publish: vi.fn().mockResolvedValue({
          externalEventId: eventId,
          outcome: "accepted",
        }),
      };
      const fn = createCompanyBrainOutboxDispatcher(
        new Inngest({ id: "company-brain-outbox-test", isDev: true }),
        database,
        { claimToken: () => claimToken, now: () => now, publisher },
      );
      const result = await new InngestTestEngine({ function: fn }).execute({
        events: [
          { data: { cron: "*/1 * * * *" }, name: "inngest/scheduled.timer" },
        ],
      });
      expect(result.error).toBeUndefined();
      expect(result.result).toMatchObject({
        claimedCount: 1,
        publishedCount: 1,
      });
      expect(database.recoverCompanyBrainGenerations).toHaveBeenCalledWith(25);
      expect(publisher.publish).toHaveBeenCalledWith(
        expect.objectContaining({
          envelope: expect.objectContaining({ causationId }),
          eventName: "provena/company-brain.generate.requested.v1",
        }),
      );
      expect(database.markCompanyBrainOutboxPublished).toHaveBeenCalledTimes(1);
    },
  );
});
