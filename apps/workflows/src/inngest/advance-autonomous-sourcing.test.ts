// @vitest-environment node

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const logged = vi.hoisted(
  () => [] as { fields: Record<string, unknown>; message: string }[],
);
vi.mock("../observability", () => ({
  workflowsLogger: {
    debug: vi.fn(),
    error: vi.fn(),
    info: vi.fn((fields: Record<string, unknown>, message: string) => {
      logged.push({ fields, message });
    }),
    warn: vi.fn(),
  },
}));

import type { EnqueuedAutonomousSourcingLearningRun } from "@provena/application";
import { assertNoPersonalData } from "@provena/testkit";

import { createAdvanceAutonomousSourcing } from "./advance-autonomous-sourcing";

const queued = (n: number): EnqueuedAutonomousSourcingLearningRun => ({
  outboxEventId: `00000000-0000-4000-8000-00000000c1${n}`,
  roleId: `00000000-0000-4000-8000-00000000c2${n}`,
  runId: `00000000-0000-4000-8000-00000000c3${n}`,
  triggerKind: "decision_batch",
});

const tick = {
  data: { cron: "*/5 * * * *" },
  name: "inngest/scheduled.timer",
};

const client = () =>
  new Inngest({ id: "advance-autonomous-sourcing-test", isDev: true });

beforeEach(() => {
  logged.length = 0;
});

describe("advance autonomous sourcing cron", () => {
  it("runs every five minutes, one sweeper at a time, with two crash retries", () => {
    const fn = createAdvanceAutonomousSourcing(client(), {
      enqueueDueAutonomousSourcingLearningRuns: vi.fn(),
    });

    expect(fn.opts).toMatchObject({
      concurrency: { limit: 1 },
      id: "advance-autonomous-sourcing-v1",
      retries: 2,
      triggers: [{ cron: "*/5 * * * *" }],
    });
  });

  it("queues the due runs in one step and reports a count only", async () => {
    const enqueueDueAutonomousSourcingLearningRuns = vi
      .fn()
      .mockResolvedValue([queued(1), queued(2)]);
    const fn = createAdvanceAutonomousSourcing(client(), {
      enqueueDueAutonomousSourcingLearningRuns,
    });

    const result = await new InngestTestEngine({ function: fn }).execute({
      events: [tick],
    });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({ enqueued_count: 2 });
    expect(Object.keys(result.state)).toHaveLength(1);
    expect(enqueueDueAutonomousSourcingLearningRuns).toHaveBeenCalledTimes(1);
    expect(enqueueDueAutonomousSourcingLearningRuns).toHaveBeenCalledWith({
      batchSize: 25,
      correlationId: expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
      ),
    });
    expect(logged).toEqual([
      {
        fields: { enqueued_count: 2 },
        message: "autonomous_sourcing_learning_runs_enqueued",
      },
    ]);
    assertNoPersonalData("advance result", result.result);
    assertNoPersonalData("advance log records", logged);
  });

  it("queues nothing while no Role is due, or the prompt is not active", async () => {
    const fn = createAdvanceAutonomousSourcing(client(), {
      enqueueDueAutonomousSourcingLearningRuns: vi.fn().mockResolvedValue([]),
    });

    const result = await new InngestTestEngine({ function: fn }).execute({
      events: [tick],
    });

    expect(result.result).toEqual({ enqueued_count: 0 });
  });

  it("fails the step when the door fails, so the retries run it again", async () => {
    const fn = createAdvanceAutonomousSourcing(client(), {
      enqueueDueAutonomousSourcingLearningRuns: vi
        .fn()
        .mockRejectedValue(new Error("database unavailable")),
    });

    const result = await new InngestTestEngine({ function: fn }).execute({
      events: [tick],
    });

    expect(result.error).toBeDefined();
  });
});
