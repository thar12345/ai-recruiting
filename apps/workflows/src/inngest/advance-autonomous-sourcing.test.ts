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

import type {
  AdvanceAutonomousSourcingRolePortResult,
  EnqueuedAutonomousSourcingLearningRun,
} from "@provena/application";
import { assertNoPersonalData } from "@provena/testkit";

import { workflowsLogger } from "../observability";
import { createAdvanceAutonomousSourcing } from "./advance-autonomous-sourcing";

const queued = (n: number): EnqueuedAutonomousSourcingLearningRun => ({
  outboxEventId: `00000000-0000-4000-8000-00000000c1${n}`,
  roleId: `00000000-0000-4000-8000-00000000c2${n}`,
  runId: `00000000-0000-4000-8000-00000000c3${n}`,
  triggerKind: "decision_batch",
});

const roleId = (n: number) => `00000000-0000-4000-8000-0000000d0${n}`;

const visit = (
  overrides: Partial<AdvanceAutonomousSourcingRolePortResult> = {},
): AdvanceAutonomousSourcingRolePortResult => ({
  clearedReason: null,
  cycleId: null,
  outboxEventId: null,
  outcome: "waiting",
  state: "waiting_for_decisions",
  ...overrides,
});

type Doors = Parameters<typeof createAdvanceAutonomousSourcing>[1];

const doors = (overrides: Partial<Doors> = {}): Doors => ({
  advanceAutonomousSourcingRole: vi.fn().mockResolvedValue(visit()),
  enqueueDueAutonomousSourcingLearningRuns: vi.fn().mockResolvedValue([]),
  listAutonomousSourcingRolesToAdvance: vi.fn().mockResolvedValue([]),
  ...overrides,
});

const noAdvance = {
  busy: 0,
  cleared: 0,
  failed: 0,
  paused: 0,
  roles: 0,
  started: 0,
  waiting: 0,
};

const tick = {
  data: { cron: "*/5 * * * *" },
  name: "inngest/scheduled.timer",
};

const uuidV4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

const client = () =>
  new Inngest({ id: "advance-autonomous-sourcing-test", isDev: true });

beforeEach(() => {
  logged.length = 0;
  vi.mocked(workflowsLogger.error).mockClear();
});

describe("advance autonomous sourcing cron", () => {
  it("runs every five minutes, one sweeper at a time, with two crash retries", () => {
    const fn = createAdvanceAutonomousSourcing(client(), doors());

    expect(fn.opts).toMatchObject({
      concurrency: { limit: 1 },
      id: "advance-autonomous-sourcing-v1",
      retries: 2,
      triggers: [{ cron: "*/5 * * * *" }],
    });
  });

  it("queues the due runs, then visits every Role, in two steps that report counts only", async () => {
    const enqueueDueAutonomousSourcingLearningRuns = vi
      .fn()
      .mockResolvedValue([queued(1), queued(2)]);
    const listAutonomousSourcingRolesToAdvance = vi
      .fn()
      .mockResolvedValue([roleId(1), roleId(2), roleId(3), roleId(4)]);
    const advanceAutonomousSourcingRole = vi
      .fn()
      .mockResolvedValueOnce(
        visit({
          cycleId: "00000000-0000-4000-8000-00000000e101",
          outboxEventId: "00000000-0000-4000-8000-00000000e102",
          outcome: "started",
          state: "waiting_for_cycle",
        }),
      )
      .mockResolvedValueOnce(visit({ outcome: "paused", state: "paused" }))
      .mockResolvedValueOnce(
        visit({ clearedReason: "queue_full", outcome: "waiting" }),
      )
      .mockResolvedValueOnce(visit({ outcome: "busy", state: null }));
    const fn = createAdvanceAutonomousSourcing(
      client(),
      doors({
        advanceAutonomousSourcingRole,
        enqueueDueAutonomousSourcingLearningRuns,
        listAutonomousSourcingRolesToAdvance,
      }),
    );

    const result = await new InngestTestEngine({ function: fn }).execute({
      events: [tick],
    });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      busy: 1,
      cleared: 1,
      enqueued_count: 2,
      failed: 0,
      paused: 1,
      roles: 4,
      started: 1,
      waiting: 1,
    });
    expect(Object.keys(result.state)).toEqual([
      expect.any(String),
      expect.any(String),
    ]);
    expect(enqueueDueAutonomousSourcingLearningRuns).toHaveBeenCalledTimes(1);
    expect(enqueueDueAutonomousSourcingLearningRuns).toHaveBeenCalledWith({
      batchSize: 25,
      correlationId: expect.stringMatching(uuidV4),
    });
    expect(
      listAutonomousSourcingRolesToAdvance,
    ).toHaveBeenCalledExactlyOnceWith(500);
    expect(advanceAutonomousSourcingRole.mock.calls).toEqual(
      [1, 2, 3, 4].map((n) => [
        { correlationId: expect.stringMatching(uuidV4), roleId: roleId(n) },
      ]),
    );
    const correlations = new Set(
      advanceAutonomousSourcingRole.mock.calls.map(
        ([command]) => (command as { correlationId: string }).correlationId,
      ),
    );
    expect(correlations.size).toBe(1);
    expect(logged).toEqual([
      {
        fields: { enqueued_count: 2 },
        message: "autonomous_sourcing_learning_runs_enqueued",
      },
      {
        fields: {
          busy: 1,
          cleared: 1,
          failed: 0,
          paused: 1,
          roles: 4,
          started: 1,
          waiting: 1,
        },
        message: "autonomous_sourcing_advanced",
      },
    ]);
    assertNoPersonalData("advance result", result.result);
    assertNoPersonalData("advance log records", logged);
    expect(JSON.stringify(result.result)).not.toContain(roleId(1));
    expect(JSON.stringify(result.result)).not.toContain("e101");
  });

  it("queues the learning runs before it visits a Role, so a Role sees the run queued this tick", async () => {
    const order: string[] = [];
    const fn = createAdvanceAutonomousSourcing(
      client(),
      doors({
        advanceAutonomousSourcingRole: vi.fn(async () => {
          order.push("visit");
          return visit();
        }),
        enqueueDueAutonomousSourcingLearningRuns: vi.fn(async () => {
          order.push("enqueue");
          return [];
        }),
        listAutonomousSourcingRolesToAdvance: vi.fn(async () => {
          order.push("list");
          return [roleId(1)];
        }),
      }),
    );

    await new InngestTestEngine({ function: fn }).execute({ events: [tick] });

    expect(order).toEqual(["enqueue", "list", "visit"]);
  });

  it("visits no Role when none is switched on", async () => {
    const advanceAutonomousSourcingRole = vi.fn();
    const fn = createAdvanceAutonomousSourcing(
      client(),
      doors({ advanceAutonomousSourcingRole }),
    );

    const result = await new InngestTestEngine({ function: fn }).execute({
      events: [tick],
    });

    expect(result.result).toEqual({ enqueued_count: 0, ...noAdvance });
    expect(advanceAutonomousSourcingRole).not.toHaveBeenCalled();
  });

  it("goes on after one Role fails, counts it, and logs the Role and the error class only", async () => {
    const advanceAutonomousSourcingRole = vi
      .fn()
      .mockResolvedValueOnce(
        visit({
          outcome: "started",
          state: "waiting_for_cycle",
          cycleId: "00000000-0000-4000-8000-00000000e101",
          outboxEventId: "00000000-0000-4000-8000-00000000e102",
        }),
      )
      .mockRejectedValueOnce(new TypeError("canary secret text"))
      .mockResolvedValueOnce(visit());
    const fn = createAdvanceAutonomousSourcing(
      client(),
      doors({
        advanceAutonomousSourcingRole,
        listAutonomousSourcingRolesToAdvance: vi
          .fn()
          .mockResolvedValue([roleId(1), roleId(2), roleId(3)]),
      }),
    );

    const result = await new InngestTestEngine({ function: fn }).execute({
      events: [tick],
    });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      busy: 0,
      cleared: 0,
      enqueued_count: 0,
      failed: 1,
      paused: 0,
      roles: 3,
      started: 1,
      waiting: 1,
    });
    expect(advanceAutonomousSourcingRole).toHaveBeenCalledTimes(3);
    expect(workflowsLogger.error).toHaveBeenCalledExactlyOnceWith(
      { error_name: "TypeError", role_id: roleId(2) },
      "autonomous_sourcing_advance_role_failed",
    );
    expect(
      JSON.stringify(vi.mocked(workflowsLogger.error).mock.calls),
    ).not.toContain("canary");
    expect(JSON.stringify(logged)).not.toContain("canary");
  });

  it("fails the step when the list door fails, so the retries run it again", async () => {
    const fn = createAdvanceAutonomousSourcing(
      client(),
      doors({
        listAutonomousSourcingRolesToAdvance: vi
          .fn()
          .mockRejectedValue(new Error("database unavailable")),
      }),
    );

    const result = await new InngestTestEngine({ function: fn }).execute({
      events: [tick],
    });

    expect(result.error).toBeDefined();
  });

  it("queues nothing while no Role is due, or the prompt is not active", async () => {
    const fn = createAdvanceAutonomousSourcing(client(), doors());

    const result = await new InngestTestEngine({ function: fn }).execute({
      events: [tick],
    });

    expect(result.result).toEqual({ enqueued_count: 0, ...noAdvance });
  });

  it("fails the step when the door fails, so the retries run it again", async () => {
    const advanceAutonomousSourcingRole = vi.fn();
    const fn = createAdvanceAutonomousSourcing(
      client(),
      doors({
        advanceAutonomousSourcingRole,
        enqueueDueAutonomousSourcingLearningRuns: vi
          .fn()
          .mockRejectedValue(new Error("database unavailable")),
      }),
    );

    const result = await new InngestTestEngine({ function: fn }).execute({
      events: [tick],
    });

    expect(result.error).toBeDefined();
    expect(advanceAutonomousSourcingRole).not.toHaveBeenCalled();
  });
});
