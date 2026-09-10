// @vitest-environment node

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("../observability", () => ({
  workflowsLogger: {
    debug: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
  },
}));

import {
  InMemoryOutbox,
  RecordingEventPublisher,
  RecordingOperatorAlerts,
  TestClock,
  testUuid,
} from "@provena/testkit";

import { createA4StrategyOutboxDispatcher } from "./a4-strategy-outbox-dispatcher";

const startedAt = new Date("2026-09-03T12:00:00.000Z");

function envelope(eventId: string, roleId: string | null = testUuid(4)) {
  return {
    candidacyId: null,
    causationId: null,
    companyId: testUuid(2),
    correlationId: testUuid(3),
    outboxEventId: eventId,
    recordId: testUuid(5),
    roleId,
    schemaVersion: 1,
  };
}

class FakeStrategyOutboxDatabase extends InMemoryOutbox {
  readonly alerts = new RecordingOperatorAlerts();
  readonly recoverStrategyWork = vi.fn().mockResolvedValue([]);
  raise = this.alerts.raise;
}

it("recovers first and claims exactly both A4 Strategy events", async () => {
  const clock = new TestClock(startedAt);
  const database = new FakeStrategyOutboxDatabase();
  database.recoverStrategyWork.mockResolvedValueOnce([
    {
      jobId: testUuid(20),
      outboxEventId: testUuid(21),
      outcome: "requeued_missing",
    },
  ]);
  const publisher = new RecordingEventPublisher();
  const strategy = database.append(
    {
      eventType: "provena/strategy.generate.requested.v1",
      id: testUuid(11),
      payload: envelope(testUuid(11)),
    },
    clock.now(),
  );
  const agent = database.append(
    {
      eventType: "provena/strategy-agent.respond.requested.v1",
      id: testUuid(15),
      payload: envelope(testUuid(15)),
    },
    clock.now(),
  );
  const generic = database.append(
    {
      eventType: "provena/role-sending.setup.requested.v1",
      id: testUuid(12),
      payload: envelope(testUuid(12)),
    },
    clock.now(),
  );
  const a2 = database.append(
    {
      eventType: "provena/role-brain.generate.requested.v1",
      id: testUuid(13),
      payload: envelope(testUuid(13)),
    },
    clock.now(),
  );
  const a3 = database.append(
    {
      eventType: "provena/company-brain.generate.requested.v1",
      id: testUuid(14),
      payload: envelope(testUuid(14), null),
    },
    clock.now(),
  );
  const a5 = database.append(
    {
      eventType: "provena/sourcing-run.execute.requested.v1",
      id: testUuid(16),
      payload: envelope(testUuid(16)),
    },
    clock.now(),
  );
  const claim = vi.spyOn(database, "claim");
  const fn = createA4StrategyOutboxDispatcher(
    new Inngest({ id: "a4-strategy-outbox-test", isDev: true }),
    database,
    {
      claimToken: () => testUuid(90),
      now: () => clock.now(),
      publisher,
    },
  );

  const result = await new InngestTestEngine({ function: fn }).execute({
    events: [
      { data: { cron: "*/1 * * * *" }, name: "inngest/scheduled.timer" },
    ],
  });

  expect(result.error).toBeUndefined();
  expect(result.result).toEqual({
    claimLostCount: 0,
    claimedCount: 2,
    deadLetteredCount: 0,
    publishedCount: 2,
    recoveredCount: 1,
    retryScheduledCount: 0,
  });
  expect(database.recoverStrategyWork).toHaveBeenCalledWith(25);
  expect(claim).toHaveBeenCalledWith(
    expect.objectContaining({
      batchSize: 50,
      eventTypes: [
        "provena/strategy-agent.respond.requested.v1",
        "provena/strategy.generate.requested.v1",
      ],
      leaseSeconds: 300,
    }),
  );
  expect(database.recoverStrategyWork.mock.invocationCallOrder[0]).toBeLessThan(
    claim.mock.invocationCallOrder[0] ?? 0,
  );
  expect(strategy.status).toBe("succeeded");
  expect(agent.status).toBe("succeeded");
  expect(generic.status).toBe("pending");
  expect(a2.status).toBe("pending");
  expect(a3.status).toBe("pending");
  expect(a5.status).toBe("pending");
  expect(publisher.published.map(({ eventName }) => eventName).sort()).toEqual([
    "provena/strategy-agent.respond.requested.v1",
    "provena/strategy.generate.requested.v1",
  ]);
});

it("keeps the checked singleton retry and schedule policy", () => {
  const fn = createA4StrategyOutboxDispatcher(
    new Inngest({ id: "a4-strategy-policy-test", isDev: true }),
    new FakeStrategyOutboxDatabase(),
  );

  expect(fn.opts).toMatchObject({
    concurrency: 1,
    retries: 8,
  });
  expect(fn.opts.triggers).toHaveLength(2);
});

it("keeps database failure detail out of durable Inngest error data", async () => {
  const database = new FakeStrategyOutboxDatabase();
  const privateSentinel = "private-brain-value-must-not-persist";
  vi.spyOn(database, "claim").mockRejectedValueOnce(new Error(privateSentinel));
  const fn = createA4StrategyOutboxDispatcher(
    new Inngest({ id: "a4-strategy-private-error-test", isDev: true }),
    database,
    {
      claimToken: () => testUuid(90),
      now: () => startedAt,
      publisher: new RecordingEventPublisher(),
    },
  );

  const result = await new InngestTestEngine({ function: fn }).execute({
    events: [
      { data: { cron: "*/1 * * * *" }, name: "inngest/scheduled.timer" },
    ],
  });

  expect(result.error).toMatchObject({
    message: "a4_strategy_outbox_dispatch_failed",
  });
  expect(JSON.stringify(result.error)).not.toContain(privateSentinel);
});

it("keeps recovery failure detail out of durable Inngest error data", async () => {
  const database = new FakeStrategyOutboxDatabase();
  const privateSentinel = "private-recovery-value-must-not-persist";
  database.recoverStrategyWork.mockRejectedValueOnce(
    new Error(privateSentinel),
  );
  const fn = createA4StrategyOutboxDispatcher(
    new Inngest({ id: "a4-strategy-private-recovery-test", isDev: true }),
    database,
  );

  const result = await new InngestTestEngine({ function: fn }).execute({
    events: [
      { data: { cron: "*/1 * * * *" }, name: "inngest/scheduled.timer" },
    ],
  });

  expect(result.error).toMatchObject({
    message: "a4_strategy_recovery_failed",
  });
  expect(JSON.stringify(result.error)).not.toContain(privateSentinel);
});
