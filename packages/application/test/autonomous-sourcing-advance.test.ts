import { describe, expect, it, vi } from "vitest";

import {
  advanceAutonomousSourcing,
  autonomousSourcingAdvanceSweepLimit,
  loadAutonomousSourcingAdvance,
  resumeAutonomousSourcing,
  type AdvanceAutonomousSourcingRolePortResult,
  type AutonomousSourcingAdvancePort,
  type AutonomousSourcingAdvanceView,
  type AutonomousSourcingAdvanceWorkerPort,
  type ResumeAutonomousSourcingCommand,
} from "../src/index.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const correlationId = id(900);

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

function workerOf(
  roles: readonly string[],
  visits: (roleId: string) => AdvanceAutonomousSourcingRolePortResult,
): AutonomousSourcingAdvanceWorkerPort & {
  advanceAutonomousSourcingRole: ReturnType<typeof vi.fn>;
  listAutonomousSourcingRolesToAdvance: ReturnType<typeof vi.fn>;
} {
  return {
    advanceAutonomousSourcingRole: vi.fn(
      async (command: Readonly<{ roleId: string }>) => visits(command.roleId),
    ),
    listAutonomousSourcingRolesToAdvance: vi.fn(async () => roles),
  };
}

describe("advanceAutonomousSourcing", () => {
  it("visits each Role once with one correlation id and counts what each visit did", async () => {
    const port = workerOf(
      [id(1), id(2), id(3), id(4), id(5), id(6)],
      (roleId) =>
        ({
          [id(1)]: visit({
            cycleId: id(11),
            outboxEventId: id(12),
            outcome: "started",
            state: "waiting_for_cycle",
          }),
          [id(2)]: visit({ outcome: "paused", state: "paused" }),
          [id(3)]: visit({
            clearedReason: "queue_full",
            outcome: "waiting",
          }),
          [id(4)]: visit({ outcome: "busy", state: null }),
          [id(5)]: visit({ outcome: "not_enabled", state: "not_enabled" }),
          [id(6)]: visit({
            clearedReason: "targets_exhausted",
            cycleId: id(13),
            outboxEventId: id(14),
            outcome: "started",
            state: "waiting_for_cycle",
          }),
        })[roleId]!,
    );

    const result = await advanceAutonomousSourcing(port, { correlationId });

    expect(result).toEqual({
      busy: 1,
      cleared: 2,
      failed: 0,
      paused: 1,
      roles: 6,
      started: 2,
      waiting: 1,
    });
    expect(port.listAutonomousSourcingRolesToAdvance).toHaveBeenCalledWith(
      autonomousSourcingAdvanceSweepLimit,
    );
    expect(port.advanceAutonomousSourcingRole.mock.calls).toEqual(
      [1, 2, 3, 4, 5, 6].map((n) => [{ correlationId, roleId: id(n) }]),
    );
  });

  it("asks for as many Roles as the list door returns, and no more when told", async () => {
    expect(autonomousSourcingAdvanceSweepLimit).toBe(500);
    const port = workerOf([], () => visit());
    await advanceAutonomousSourcing(port, { correlationId, limit: 25 });
    expect(port.listAutonomousSourcingRolesToAdvance).toHaveBeenCalledWith(25);
  });

  it("reports an empty sweep as zeros", async () => {
    const result = await advanceAutonomousSourcing(
      workerOf([], () => visit()),
      { correlationId },
    );
    expect(result).toEqual({
      busy: 0,
      cleared: 0,
      failed: 0,
      paused: 0,
      roles: 0,
      started: 0,
      waiting: 0,
    });
  });

  it("goes on after one Role throws, and names the Role and the error class only", async () => {
    const failures: unknown[] = [];
    const port = workerOf([id(1), id(2), id(3)], (roleId) => {
      if (roleId === id(2)) {
        throw new TypeError("secret canary text that must not be kept");
      }
      return visit({ outcome: "started", state: "waiting_for_cycle" });
    });

    const result = await advanceAutonomousSourcing(port, {
      correlationId,
      onFailure: (failure) => failures.push(failure),
    });

    expect(result).toEqual({
      busy: 0,
      cleared: 0,
      failed: 1,
      paused: 0,
      roles: 3,
      started: 2,
      waiting: 0,
    });
    expect(failures).toEqual([{ errorName: "TypeError", roleId: id(2) }]);
    expect(JSON.stringify(failures)).not.toContain("canary");
    expect(port.advanceAutonomousSourcingRole).toHaveBeenCalledTimes(3);
  });

  it("names a thrown value that is not an error without keeping it", async () => {
    const failures: unknown[] = [];
    const port = workerOf([id(1)], () => {
      throw "plain string";
    });
    await advanceAutonomousSourcing(port, {
      correlationId,
      onFailure: (failure) => failures.push(failure),
    });
    expect(failures).toEqual([{ errorName: "UnknownError", roleId: id(1) }]);
  });

  it("fails the sweep when the list door fails, because no Role was visited", async () => {
    const port = workerOf([], () => visit());
    port.listAutonomousSourcingRolesToAdvance.mockRejectedValue(
      new Error("database unavailable"),
    );
    await expect(
      advanceAutonomousSourcing(port, { correlationId }),
    ).rejects.toThrow("database unavailable");
    expect(port.advanceAutonomousSourcingRole).not.toHaveBeenCalled();
  });

  it("reports counts and nothing else", async () => {
    const result = await advanceAutonomousSourcing(
      workerOf([id(1)], () =>
        visit({
          cycleId: id(11),
          outboxEventId: id(12),
          outcome: "started",
        }),
      ),
      { correlationId },
    );
    expect(Object.keys(result).sort()).toEqual([
      "busy",
      "cleared",
      "failed",
      "paused",
      "roles",
      "started",
      "waiting",
    ]);
    expect(JSON.stringify(result)).not.toContain(id(1));
    expect(JSON.stringify(result)).not.toContain(id(11));
  });
});

describe("the web side of the advance", () => {
  const actor = { actorAuthUserId: id(2), actorMemberId: id(1) };
  const view: AutonomousSourcingAdvanceView = {
    decisionBatchMin: 10,
    decisionsSinceCycle: 12,
    enabled: true,
    latestCycle: {
      cycleNumber: 3,
      decided: 8,
      requiredPercent: 80,
      waiting: 2,
    },
    lockVersion: 4,
    monthResetsAt: new Date("2026-12-01T00:00:00.000Z"),
    overridable: true,
    pauseReason: "queue_full",
    pausedAt: new Date("2026-11-22T06:00:00.000Z"),
    queueLimit: 150,
    runNowBlocker: "paused",
    state: "paused",
    undecidedTotal: 151,
    weekResetsAt: new Date("2026-12-07T00:00:00.000Z"),
    weekTimeZone: "UTC",
  };

  it("hands the read to the port as it is", async () => {
    const port: Pick<
      AutonomousSourcingAdvancePort,
      "loadAutonomousSourcingAdvance"
    > = {
      loadAutonomousSourcingAdvance: vi.fn(async () => ({
        outcome: "loaded" as const,
        view,
      })),
    };
    await expect(
      loadAutonomousSourcingAdvance(port, actor, id(5)),
    ).resolves.toEqual({ outcome: "loaded", view });
    expect(port.loadAutonomousSourcingAdvance).toHaveBeenCalledWith(
      actor,
      id(5),
    );
  });

  it("hands a Resume to the port with the lock version the Member saw", async () => {
    const command: ResumeAutonomousSourcingCommand = {
      ...actor,
      correlationId: id(7),
      expectedLockVersion: 4,
      idempotencyKey: id(6),
      roleId: id(5),
    };
    const port: Pick<
      AutonomousSourcingAdvancePort,
      "resumeAutonomousSourcing"
    > = {
      resumeAutonomousSourcing: vi.fn(async () => ({
        lockVersion: 5,
        outcome: "resumed" as const,
        wasReplayed: false,
      })),
    };
    await expect(resumeAutonomousSourcing(port, command)).resolves.toEqual({
      lockVersion: 5,
      outcome: "resumed",
      wasReplayed: false,
    });
    expect(port.resumeAutonomousSourcing).toHaveBeenCalledWith(command);
  });
});
