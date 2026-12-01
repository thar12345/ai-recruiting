import { beforeEach, describe, expect, it, vi } from "vitest";

const prisma = vi.hoisted(() => ({
  disconnect: vi.fn(async () => undefined),
  query: vi.fn(),
}));
vi.mock("@prisma/adapter-pg", () => ({ PrismaPg: class {} }));
vi.mock("../src/generated/prisma/client.ts", () => ({
  Prisma: { TransactionIsolationLevel: { ReadCommitted: "ReadCommitted" } },
  PrismaClient: class {
    readonly $queryRaw = prisma.query;
    readonly $disconnect = prisma.disconnect;
  },
}));

import {
  autonomousSourcingEnrolOutcomes,
  autonomousSourcingMemberStartOutcomes,
  autonomousSourcingStartAttemptOutcomes,
  autonomousSourcingStartWaits,
} from "@provena/domain";

import {
  createAutonomousSourcingStartWebRepository,
  createAutonomousSourcingStartWorkerRepository,
} from "../src/autonomous-sourcing/start-repository.ts";
import { createDatabase, RuntimeDatabaseError } from "../src/client.ts";

const id = (n: number): string =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const ids = {
  actor: id(1),
  auth: id(2),
  build: id(3),
  correlation: id(5),
  cycle: id(6),
  key: id(7),
  role: id(10),
  role2: id(11),
  start: id(12),
};
const actor = { actorAuthUserId: ids.auth, actorMemberId: ids.actor };

class RepositoryError extends Error {}
const createError = () => new RepositoryError("refused");

function executorReturning(rows: unknown) {
  return vi.fn(async () => rows);
}
type Executor = ReturnType<typeof executorReturning>;
function valuesOf(execute: Executor): readonly unknown[] {
  const arguments_ = execute.mock.calls[0] as unknown as unknown[];
  return arguments_.slice(1);
}
const worker = (execute: Executor) =>
  createAutonomousSourcingStartWorkerRepository(execute, createError);
const web = (execute: Executor) =>
  createAutonomousSourcingStartWebRepository(execute, createError);

beforeEach(() => {
  prisma.query.mockReset();
});

describe("the Roles to start", () => {
  it("sends the limit and reads the Role ids", async () => {
    const execute = executorReturning([
      { roleId: ids.role },
      { roleId: ids.role2 },
    ]);
    expect(
      await worker(execute).listAutonomousSourcingRolesToEnrol(100),
    ).toEqual([ids.role, ids.role2]);
    expect(valuesOf(execute)).toEqual([100]);
  });

  it("reads none", async () => {
    expect(
      await worker(executorReturning([])).listAutonomousSourcingRolesToEnrol(1),
    ).toEqual([]);
  });

  it("refuses a limit outside 1 to 500, a bad id, a repeated id, too many rows and a bad key", async () => {
    const execute = executorReturning([]);
    for (const limit of [0, 501, 1.5, Number.NaN]) {
      await expect(
        worker(execute).listAutonomousSourcingRolesToEnrol(limit),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
    expect(execute).not.toHaveBeenCalled();
    for (const rows of [
      [{ roleId: "nope" }],
      [{ roleId: ids.role }, { roleId: ids.role }],
      [{ roleId: ids.role }, { roleId: ids.role2 }],
      [{ roleId: ids.role, extra: 1 }],
      [{ id: ids.role }],
      "rows",
    ]) {
      await expect(
        worker(executorReturning(rows)).listAutonomousSourcingRolesToEnrol(1),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
  });
});

describe("starting one Role", () => {
  const command = { correlationId: ids.correlation, roleId: ids.role };

  it("sends both ids normalized and reads a started Role with its build and start", async () => {
    const execute = executorReturning([
      { buildId: ids.build, outcome: "started", startId: ids.start },
    ]);
    expect(
      await worker(execute).enrolAutonomousSourcingRole({
        ...command,
        roleId: ids.role.toUpperCase(),
      }),
    ).toEqual({ buildId: ids.build, outcome: "started", startId: ids.start });
    expect(valuesOf(execute)).toEqual([ids.role, ids.correlation]);
  });

  it("reads every other answer with no start and no build", async () => {
    for (const outcome of autonomousSourcingEnrolOutcomes) {
      if (outcome === "started") continue;
      expect(
        await worker(
          executorReturning([{ buildId: null, outcome, startId: null }]),
        ).enrolAutonomousSourcingRole(command),
      ).toEqual({ buildId: null, outcome, startId: null });
    }
  });

  it("refuses an unknown answer, a started Role without ids, a refusal with an id, an extra or missing key and a bad input", async () => {
    for (const rows of [
      [{ buildId: null, outcome: "restarted", startId: null }],
      [{ buildId: null, outcome: "started", startId: ids.start }],
      [{ buildId: ids.build, outcome: "started", startId: null }],
      [{ buildId: ids.build, outcome: "busy", startId: null }],
      [{ buildId: null, outcome: "has_settings", startId: ids.start }],
      [{ buildId: null, extra: 1, outcome: "busy", startId: null }],
      [{ outcome: "busy" }],
      [],
      [
        { buildId: null, outcome: "busy", startId: null },
        { buildId: null, outcome: "busy", startId: null },
      ],
    ]) {
      await expect(
        worker(executorReturning(rows)).enrolAutonomousSourcingRole(command),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
    const execute = executorReturning([]);
    for (const bad of [
      { ...command, roleId: "nope" },
      { ...command, correlationId: "nope" },
    ]) {
      await expect(
        worker(execute).enrolAutonomousSourcingRole(bad),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
    expect(execute).not.toHaveBeenCalled();
  });

  it("turns a failing query into the repository's error", async () => {
    const execute = vi.fn(async () => {
      throw new Error("secret detail");
    });
    await expect(
      worker(execute).enrolAutonomousSourcingRole(command),
    ).rejects.toBeInstanceOf(RepositoryError);
  });
});

describe("the starts whose build has ended", () => {
  it("sends the limit and reads each start with its Role and kind", async () => {
    const execute = executorReturning([
      { roleId: ids.role, startId: ids.start, startKind: "automatic" },
      { roleId: ids.role2, startId: id(13), startKind: "member" },
    ]);
    expect(
      await worker(execute).listAutonomousSourcingRoleStartsToOpen(20),
    ).toEqual([
      { roleId: ids.role, startId: ids.start, startKind: "automatic" },
      { roleId: ids.role2, startId: id(13), startKind: "member" },
    ]);
    expect(valuesOf(execute)).toEqual([20]);
  });

  it("refuses a limit outside 1 to 100, an unknown kind, a repeated start and too many rows", async () => {
    for (const limit of [0, 101, 2.5]) {
      await expect(
        worker(executorReturning([])).listAutonomousSourcingRoleStartsToOpen(
          limit,
        ),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
    for (const rows of [
      [{ roleId: ids.role, startId: ids.start, startKind: "robot" }],
      [
        { roleId: ids.role, startId: ids.start, startKind: "member" },
        { roleId: ids.role2, startId: ids.start, startKind: "member" },
      ],
      [{ roleId: ids.role, startKind: "member" }],
    ]) {
      await expect(
        worker(executorReturning(rows)).listAutonomousSourcingRoleStartsToOpen(
          20,
        ),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
    await expect(
      worker(
        executorReturning([
          { roleId: ids.role, startId: ids.start, startKind: "member" },
          { roleId: ids.role2, startId: id(13), startKind: "member" },
        ]),
      ).listAutonomousSourcingRoleStartsToOpen(1),
    ).rejects.toBeInstanceOf(RepositoryError);
  });
});

describe("recording an attempt", () => {
  const opened = {
    attemptOutcome: "opened",
    correlationId: ids.correlation,
    cycleId: ids.cycle,
    missingParts: [],
    startId: ids.start,
  } as const;

  it("sends the start, the answer, the round, the parts and the correlation id", async () => {
    const execute = executorReturning([
      { outcome: "recorded", status: "opened" },
    ]);
    expect(
      await worker(execute).recordAutonomousSourcingRoleStartAttempt({
        ...opened,
        startId: ids.start.toUpperCase(),
      }),
    ).toEqual({ outcome: "recorded", status: "opened" });
    expect(valuesOf(execute)).toEqual([
      ids.start,
      "opened",
      ids.cycle,
      [],
      ids.correlation,
    ]);
  });

  it("sends the missing parts of a brief that is not ready", async () => {
    const execute = executorReturning([
      { outcome: "recorded", status: "pending" },
    ]);
    await worker(execute).recordAutonomousSourcingRoleStartAttempt({
      ...opened,
      attemptOutcome: "not_ready",
      cycleId: null,
      missingParts: ["client_stage_unknown", "role_title_screened"],
    });
    expect(valuesOf(execute)).toEqual([
      ids.start,
      "not_ready",
      null,
      ["client_stage_unknown", "role_title_screened"],
      ids.correlation,
    ]);
  });

  it("reads each outcome with the state it leaves", async () => {
    for (const status of ["pending", "opened", "superseded", "cancelled"]) {
      expect(
        await worker(
          executorReturning([{ outcome: "recorded", status }]),
        ).recordAutonomousSourcingRoleStartAttempt(opened),
      ).toEqual({ outcome: "recorded", status });
    }
    for (const status of ["opened", "superseded", "cancelled"]) {
      expect(
        await worker(
          executorReturning([{ outcome: "already_settled", status }]),
        ).recordAutonomousSourcingRoleStartAttempt(opened),
      ).toEqual({ outcome: "already_settled", status });
    }
    for (const outcome of ["not_found", "invalid_request"]) {
      expect(
        await worker(
          executorReturning([{ outcome, status: null }]),
        ).recordAutonomousSourcingRoleStartAttempt(opened),
      ).toEqual({ outcome, status: null });
    }
  });

  it("refuses a state that does not fit the outcome, an unknown outcome and an extra key", async () => {
    for (const rows of [
      [{ outcome: "recorded", status: null }],
      [{ outcome: "recorded", status: "closed" }],
      [{ outcome: "already_settled", status: "pending" }],
      [{ outcome: "already_settled", status: null }],
      [{ outcome: "not_found", status: "pending" }],
      [{ outcome: "stored", status: "pending" }],
      [{ outcome: "recorded", status: "pending", extra: 1 }],
      [],
    ]) {
      await expect(
        worker(
          executorReturning(rows),
        ).recordAutonomousSourcingRoleStartAttempt(opened),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
  });

  it("refuses a bad id, an unknown answer or part, a round the answer does not take and parts it does not take", async () => {
    const execute = executorReturning([]);
    for (const bad of [
      { ...opened, startId: "nope" },
      { ...opened, correlationId: "nope" },
      { ...opened, cycleId: "nope" },
      { ...opened, attemptOutcome: "stored" as never },
      { ...opened, missingParts: ["seniority" as never] },
      { ...opened, cycleId: null },
      { ...opened, attemptOutcome: "paused" as const },
      { ...opened, attemptOutcome: "not_ready" as const, cycleId: null },
      {
        ...opened,
        attemptOutcome: "paused" as const,
        cycleId: null,
        missingParts: ["client_stage_unknown" as const],
      },
      {
        ...opened,
        missingParts: ["client_stage_unknown", "client_stage_unknown"] as never,
      },
    ]) {
      await expect(
        worker(execute).recordAutonomousSourcingRoleStartAttempt(bad),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
    expect(execute).not.toHaveBeenCalled();
  });

  it("accepts every answer a round can give", async () => {
    for (const attemptOutcome of autonomousSourcingStartAttemptOutcomes) {
      const execute = executorReturning([
        { outcome: "recorded", status: "pending" },
      ]);
      await worker(execute).recordAutonomousSourcingRoleStartAttempt({
        ...opened,
        attemptOutcome,
        cycleId:
          attemptOutcome === "opened" || attemptOutcome === "replayed"
            ? ids.cycle
            : null,
        missingParts:
          attemptOutcome === "not_ready" ? ["role_title_screened"] : [],
      });
      expect(execute).toHaveBeenCalledTimes(1);
    }
  });
});

describe("a Member's start", () => {
  const command = {
    ...actor,
    correlationId: ids.correlation,
    expectedLockVersion: BigInt(0),
    idempotencyKey: ids.key,
    roleId: ids.role,
  };

  it("sends every id normalized and the lock version, and reads a started Role", async () => {
    const execute = executorReturning([
      {
        lockVersion: 1,
        outcome: "started",
        startId: ids.start,
        wasReplayed: false,
      },
    ]);
    expect(
      await web(execute).startAutonomousSourcingRolePersonas({
        ...command,
        roleId: ids.role.toUpperCase(),
      }),
    ).toEqual({
      lockVersion: BigInt(1),
      outcome: "started",
      startId: ids.start,
      wasReplayed: false,
    });
    expect(valuesOf(execute)).toEqual([
      ids.actor,
      ids.auth,
      ids.role,
      BigInt(0),
      ids.key,
      ids.correlation,
    ]);
  });

  it("reads a replay with its start and the first attempt's lock version", async () => {
    expect(
      await web(
        executorReturning([
          {
            lockVersion: BigInt(4),
            outcome: "replayed",
            startId: ids.start,
            wasReplayed: true,
          },
        ]),
      ).startAutonomousSourcingRolePersonas(command),
    ).toEqual({
      lockVersion: BigInt(4),
      outcome: "replayed",
      startId: ids.start,
      wasReplayed: true,
    });
  });

  it("reads every refusal: those that name the Role's state carry its lock version, the others none", async () => {
    for (const outcome of autonomousSourcingMemberStartOutcomes) {
      if (outcome === "started" || outcome === "replayed") continue;
      const free = [
        "actor_forbidden",
        "invalid_request",
        "role_not_found",
      ].includes(outcome);
      expect(
        await web(
          executorReturning([
            {
              lockVersion: free ? null : 3,
              outcome,
              startId: null,
              wasReplayed: false,
            },
          ]),
        ).startAutonomousSourcingRolePersonas(command),
      ).toEqual({
        lockVersion: free ? null : BigInt(3),
        outcome,
        startId: null,
        wasReplayed: false,
      });
    }
  });

  it("refuses an answer that does not fit its outcome", async () => {
    for (const row of [
      { lockVersion: 1, outcome: "started", startId: null, wasReplayed: false },
      {
        lockVersion: 0,
        outcome: "started",
        startId: ids.start,
        wasReplayed: false,
      },
      {
        lockVersion: null,
        outcome: "started",
        startId: ids.start,
        wasReplayed: false,
      },
      {
        lockVersion: 1,
        outcome: "started",
        startId: ids.start,
        wasReplayed: true,
      },
      {
        lockVersion: 1,
        outcome: "replayed",
        startId: ids.start,
        wasReplayed: false,
      },
      {
        lockVersion: 1,
        outcome: "unchanged",
        startId: ids.start,
        wasReplayed: false,
      },
      {
        lockVersion: 1,
        outcome: "actor_forbidden",
        startId: null,
        wasReplayed: false,
      },
      {
        lockVersion: null,
        outcome: "state_conflict",
        startId: null,
        wasReplayed: false,
      },
      {
        lockVersion: -1,
        outcome: "state_conflict",
        startId: null,
        wasReplayed: false,
      },
      {
        lockVersion: 1.5,
        outcome: "state_conflict",
        startId: null,
        wasReplayed: false,
      },
      {
        lockVersion: 1,
        outcome: "restarted",
        startId: null,
        wasReplayed: false,
      },
      {
        lockVersion: 1,
        outcome: "unchanged",
        startId: null,
        wasReplayed: false,
        extra: 1,
      },
    ]) {
      await expect(
        web(executorReturning([row])).startAutonomousSourcingRolePersonas(
          command,
        ),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
    await expect(
      web(executorReturning([])).startAutonomousSourcingRolePersonas(command),
    ).rejects.toBeInstanceOf(RepositoryError);
  });

  it("refuses a bad input before any query", async () => {
    const execute = executorReturning([]);
    for (const bad of [
      { ...command, actorMemberId: "nope" },
      { ...command, actorAuthUserId: "nope" },
      { ...command, roleId: "nope" },
      { ...command, idempotencyKey: "nope" },
      { ...command, correlationId: "nope" },
      { ...command, expectedLockVersion: BigInt(-1) },
      { ...command, expectedLockVersion: 0 as never },
    ]) {
      await expect(
        web(execute).startAutonomousSourcingRolePersonas(bad),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
    expect(execute).not.toHaveBeenCalled();
  });
});

function summary(overrides: Record<string, unknown> = {}) {
  return {
    attemptCount: 0,
    buildId: ids.build,
    buildStatus: "queued",
    createdAt: "2026-11-29T10:00:00.123456+00:00",
    endReason: null,
    firstCycleId: null,
    kind: "automatic",
    lastAttemptedAt: null,
    lastMissingParts: [],
    lastOutcome: null,
    openedAt: null,
    startId: ids.start,
    status: "pending",
    ...overrides,
  };
}
function stateJson(overrides: Record<string, unknown> = {}) {
  return {
    enabled: true,
    openCycleId: null,
    pauseReason: null,
    personaMode: "role_personas",
    roleId: ids.role,
    roleTitle: "Head of Sales",
    running: true,
    start: summary(),
    waits: [],
    ...overrides,
  };
}
const loaded = (states: unknown) => [{ outcome: "loaded", statesJson: states }];

describe("where Roles stand", () => {
  it("sends the actor and the Role ids normalized and reads a Role with its start", async () => {
    const execute = executorReturning(loaded([stateJson()]));
    const result = await web(execute).loadAutonomousSourcingStartState(actor, [
      ids.role.toUpperCase(),
    ]);
    expect(result).toEqual({
      outcome: "loaded",
      states: [
        {
          enabled: true,
          openCycleId: null,
          pauseReason: null,
          personaMode: "role_personas",
          roleId: ids.role,
          roleTitle: "Head of Sales",
          running: true,
          start: summary(),
          waits: [],
        },
      ],
    });
    expect(valuesOf(execute)).toEqual([ids.actor, ids.auth, [ids.role]]);
  });

  it("reads a Role that was never started, one that waits and an opened start", async () => {
    const waits = autonomousSourcingStartWaits.filter(
      (wait) => wait !== "role_title_screened",
    );
    const result = await web(
      executorReturning(
        loaded([
          stateJson({
            enabled: false,
            personaMode: null,
            running: false,
            start: null,
            waits,
          }),
          stateJson({
            openCycleId: ids.cycle,
            roleId: ids.role2,
            start: summary({
              attemptCount: 2,
              firstCycleId: ids.cycle,
              lastAttemptedAt: "2026-11-29T10:05:00+00:00",
              lastOutcome: "opened",
              openedAt: "2026-11-29T10:05:00+00:00",
              status: "opened",
            }),
          }),
        ]),
      ),
    ).loadAutonomousSourcingStartState(actor, [ids.role, ids.role2]);
    if (result.outcome !== "loaded") throw new Error("expected loaded");
    expect(result.states[0]).toMatchObject({
      personaMode: null,
      running: false,
      start: null,
      waits,
    });
    expect(result.states[1]!.start).toMatchObject({
      firstCycleId: ids.cycle,
      status: "opened",
    });
  });

  it("reads a paused Role, a pending start that waits with its parts and a cancelled start", async () => {
    const result = await web(
      executorReturning(
        loaded([
          stateJson({
            pauseReason: "member_paused",
            running: false,
            start: summary({
              attemptCount: 3,
              lastAttemptedAt: "2026-11-29T10:05:00+00:00",
              lastMissingParts: ["client_stage_unknown"],
              lastOutcome: "not_ready",
            }),
          }),
          stateJson({
            roleId: ids.role2,
            start: summary({
              endReason: "restarted",
              status: "cancelled",
            }),
          }),
        ]),
      ),
    ).loadAutonomousSourcingStartState(actor, [ids.role, ids.role2]);
    expect(result.outcome).toBe("loaded");
  });

  it("reads each refusal of the door with no states", async () => {
    expect(
      await web(
        executorReturning([{ outcome: "actor_forbidden", statesJson: null }]),
      ).loadAutonomousSourcingStartState(actor, [ids.role]),
    ).toEqual({ outcome: "actor_forbidden" });
  });

  it("refuses a state that contradicts itself, an unknown code and a Role nobody listed", async () => {
    for (const state of [
      stateJson({ running: false }),
      stateJson({ running: true, waits: ["role_inactive"] }),
      stateJson({ enabled: true, personaMode: null }),
      stateJson({
        enabled: false,
        pauseReason: "member_paused",
        running: false,
      }),
      stateJson({ pauseReason: "napping", running: false }),
      stateJson({ personaMode: "per_persona" }),
      stateJson({ waits: ["role_title_screened"], running: false }),
      stateJson({
        waits: ["monthly_cap_reached", "role_inactive"],
        running: false,
      }),
      stateJson({ waits: ["role_inactive", "role_inactive"], running: false }),
      stateJson({ waits: "none" }),
      stateJson({ roleTitle: "" }),
      stateJson({ roleTitle: 7 }),
      stateJson({ roleId: id(99) }),
      stateJson({ openCycleId: "nope" }),
      stateJson({ extra: 1 }),
      { ...stateJson(), roleTitle: undefined },
      stateJson({ start: summary({ buildStatus: "stuck" }) }),
      stateJson({ start: summary({ kind: "robot" }) }),
      stateJson({ start: summary({ lastOutcome: "stored" }) }),
      stateJson({ start: summary({ lastMissingParts: ["seniority"] }) }),
      stateJson({
        start: summary({
          lastMissingParts: ["client_stage_unknown", "client_stage_unknown"],
        }),
      }),
      stateJson({ start: summary({ attemptCount: -1 }) }),
      stateJson({ start: summary({ createdAt: "yesterday" }) }),
      stateJson({ start: summary({ status: "opened" }) }),
      stateJson({ start: summary({ firstCycleId: ids.cycle }) }),
      stateJson({ start: summary({ endReason: "restarted" }) }),
      stateJson({ start: summary({ endReason: null, status: "cancelled" }) }),
      stateJson({ start: { ...summary(), extra: 1 } }),
    ]) {
      await expect(
        web(
          executorReturning(loaded([state])),
        ).loadAutonomousSourcingStartState(actor, [ids.role]),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
    await expect(
      web(
        executorReturning(loaded([stateJson(), stateJson()])),
      ).loadAutonomousSourcingStartState(actor, [ids.role]),
    ).rejects.toBeInstanceOf(RepositoryError);
    await expect(
      web(executorReturning(loaded("states"))).loadAutonomousSourcingStartState(
        actor,
        [ids.role],
      ),
    ).rejects.toBeInstanceOf(RepositoryError);
    await expect(
      web(
        executorReturning([{ outcome: "actor_forbidden", statesJson: [] }]),
      ).loadAutonomousSourcingStartState(actor, [ids.role]),
    ).rejects.toBeInstanceOf(RepositoryError);
    await expect(
      web(
        executorReturning([{ outcome: "invalid_request", statesJson: null }]),
      ).loadAutonomousSourcingStartState(actor, [ids.role]),
    ).rejects.toBeInstanceOf(RepositoryError);
  });

  it("refuses a bad actor, a bad Role id and more than 500 Roles before any query", async () => {
    const execute = executorReturning([]);
    for (const [who, roles] of [
      [{ ...actor, actorMemberId: "nope" }, [ids.role]],
      [{ ...actor, actorAuthUserId: "nope" }, [ids.role]],
      [actor, ["nope"]],
      [actor, Array.from({ length: 501 }, (_, index) => id(1000 + index))],
    ] as const) {
      await expect(
        web(execute).loadAutonomousSourcingStartState(who, roles),
      ).rejects.toBeInstanceOf(RepositoryError);
    }
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("the runtime guard", () => {
  it("serves the four worker doors to the worker runtime only", async () => {
    const calls = (database: ReturnType<typeof createDatabase>) => [
      () => database.listAutonomousSourcingRolesToEnrol(10),
      () =>
        database.enrolAutonomousSourcingRole({
          correlationId: ids.correlation,
          roleId: ids.role,
        }),
      () => database.listAutonomousSourcingRoleStartsToOpen(10),
      () =>
        database.recordAutonomousSourcingRoleStartAttempt({
          attemptOutcome: "paused",
          correlationId: ids.correlation,
          cycleId: null,
          missingParts: [],
          startId: ids.start,
        }),
    ];
    const webDatabase = createDatabase("postgresql://web.invalid/db", {
      runtime: "web",
    });
    for (const call of calls(webDatabase)) {
      await expect(call()).rejects.toBeInstanceOf(RuntimeDatabaseError);
    }
    expect(prisma.query).not.toHaveBeenCalled();
    await webDatabase.close();

    const workerDatabase = createDatabase("postgresql://worker.invalid/db", {
      runtime: "worker",
    });
    prisma.query.mockResolvedValue([{ roleId: ids.role }]);
    await expect(calls(workerDatabase)[0]!()).resolves.toEqual([ids.role]);
    prisma.query.mockResolvedValue([
      { buildId: null, outcome: "busy", startId: null },
    ]);
    await expect(calls(workerDatabase)[1]!()).resolves.toEqual({
      buildId: null,
      outcome: "busy",
      startId: null,
    });
    prisma.query.mockResolvedValue([]);
    await expect(calls(workerDatabase)[2]!()).resolves.toEqual([]);
    prisma.query.mockResolvedValue([
      { outcome: "recorded", status: "pending" },
    ]);
    await expect(calls(workerDatabase)[3]!()).resolves.toEqual({
      outcome: "recorded",
      status: "pending",
    });
    await expect(
      workerDatabase.loadAutonomousSourcingStartState(actor, [ids.role]),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await workerDatabase.close();
    await expect(calls(workerDatabase)[1]!()).rejects.toBeInstanceOf(
      RuntimeDatabaseError,
    );
  });

  it("serves the two web doors to the web runtime only", async () => {
    const webDatabase = createDatabase("postgresql://web.invalid/db", {
      runtime: "web",
    });
    prisma.query.mockResolvedValue([
      {
        lockVersion: 2,
        outcome: "unchanged",
        startId: null,
        wasReplayed: false,
      },
    ]);
    await expect(
      webDatabase.startAutonomousSourcingRolePersonas({
        ...actor,
        correlationId: ids.correlation,
        expectedLockVersion: BigInt(0),
        idempotencyKey: ids.key,
        roleId: ids.role,
      }),
    ).resolves.toEqual({
      lockVersion: BigInt(2),
      outcome: "unchanged",
      startId: null,
      wasReplayed: false,
    });
    prisma.query.mockResolvedValue(loaded([]));
    await expect(
      webDatabase.loadAutonomousSourcingStartState(actor, [ids.role]),
    ).resolves.toEqual({ outcome: "loaded", states: [] });
    await webDatabase.close();
    await expect(
      webDatabase.loadAutonomousSourcingStartState(actor, [ids.role]),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);

    const workerDatabase = createDatabase("postgresql://worker.invalid/db", {
      runtime: "worker",
    });
    prisma.query.mockClear();
    await expect(
      workerDatabase.startAutonomousSourcingRolePersonas({
        ...actor,
        correlationId: ids.correlation,
        expectedLockVersion: BigInt(0),
        idempotencyKey: ids.key,
        roleId: ids.role,
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    expect(prisma.query).not.toHaveBeenCalled();
    await workerDatabase.close();
  });
});
