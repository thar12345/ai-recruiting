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

import type { ResumeAutonomousSourcingCommand } from "@provena/application";
import {
  createAutonomousSourcingAdvanceRepository,
  createAutonomousSourcingAdvanceWorkerRepository,
  type AutonomousSourcingAdvanceQueryExecutor,
} from "../src/autonomous-sourcing-advance-repository.js";
import { createDatabase, RuntimeDatabaseError } from "../src/client.ts";

const ids = {
  correlation: "44444444-4444-4444-8444-444444444444",
  cycle: "11111111-1111-4111-8111-111111111111",
  key: "33333333-3333-4333-8333-333333333333",
  member: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  outbox: "66666666-6666-4666-8666-666666666666",
  role: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  secondRole: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  user: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
};
const actor = { actorAuthUserId: ids.user, actorMemberId: ids.member };
const error = () => new Error("database unavailable");

const advanceJson = {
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
  monthResetsAt: "2026-12-01T00:00:00+00:00",
  overridable: true,
  pauseReason: "queue_full",
  pausedAt: "2026-11-22T06:00:00.123456+00:00",
  queueLimit: 150,
  runNowBlocker: "paused",
  state: "paused",
  undecidedTotal: 151,
  weekResetsAt: "2026-12-07T00:00:00+00:00",
  weekTimeZone: "UTC",
};
const loaded = { advanceJson, outcome: "loaded" };

function webRepository(rows: unknown) {
  const execute = vi
    .fn<AutonomousSourcingAdvanceQueryExecutor>()
    .mockResolvedValue(rows);
  return {
    execute,
    port: createAutonomousSourcingAdvanceRepository(execute, error),
  };
}
function workerRepository(rows: unknown) {
  const execute = vi
    .fn<AutonomousSourcingAdvanceQueryExecutor>()
    .mockResolvedValue(rows);
  return {
    execute,
    port: createAutonomousSourcingAdvanceWorkerRepository(execute, error),
  };
}

describe("autonomous sourcing advance read", () => {
  it("reads the pause, the queue, the newest cycle and what Run now says", async () => {
    const { execute, port } = webRepository([loaded]);

    expect(await port.loadAutonomousSourcingAdvance(actor, ids.role)).toEqual({
      outcome: "loaded",
      view: {
        ...advanceJson,
        monthResetsAt: new Date("2026-12-01T00:00:00.000Z"),
        pausedAt: new Date("2026-11-22T06:00:00.123Z"),
        weekResetsAt: new Date("2026-12-07T00:00:00.000Z"),
      },
    });
    expect(execute).toHaveBeenCalledOnce();
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.member,
      ids.user,
      ids.role,
    ]);
    const text = (execute.mock.calls[0]?.[0] as readonly string[]).join("?");
    expect(text).toContain(
      "private.load_autonomous_sourcing_advance_v3(\n            ?::pg_catalog.uuid, ?::pg_catalog.uuid,\n            ?::pg_catalog.uuid) as loaded",
    );
  });

  it("reads a hold as the pause, which Resume does not lift", async () => {
    for (const hold of ["member_paused", "weekly_target_met"] as const) {
      const { port } = webRepository([
        {
          advanceJson: {
            ...advanceJson,
            overridable: false,
            pauseReason: hold,
            runNowBlocker: "paused",
            state: "paused",
          },
          outcome: "loaded",
        },
      ]);
      await expect(
        port.loadAutonomousSourcingAdvance(actor, ids.role),
      ).resolves.toMatchObject({
        outcome: "loaded",
        view: {
          overridable: false,
          pauseReason: hold,
          runNowBlocker: "paused",
          state: "paused",
          weekTimeZone: "UTC",
        },
      });
    }
  });

  it("reads a Role with no pause and no cycle yet", async () => {
    const { port } = webRepository([
      {
        advanceJson: {
          ...advanceJson,
          decisionsSinceCycle: null,
          latestCycle: null,
          overridable: false,
          pauseReason: null,
          pausedAt: null,
          runNowBlocker: null,
          state: "starting",
          undecidedTotal: 0,
        },
        outcome: "loaded",
      },
    ]);
    await expect(
      port.loadAutonomousSourcingAdvance(actor, ids.role),
    ).resolves.toMatchObject({
      outcome: "loaded",
      view: {
        decisionsSinceCycle: null,
        latestCycle: null,
        pauseReason: null,
        pausedAt: null,
        runNowBlocker: null,
        state: "starting",
      },
    });
  });

  it("reads every state, pause reason and run-now reason the database can answer", async () => {
    const states = [
      "starting",
      "waiting_for_cycle",
      "waiting_for_target_list_build",
      "waiting_for_sourcing_run",
      "waiting_for_decisions",
      "waiting_for_learning",
      "company_brain_missing",
      "seniority_band_missing",
    ];
    for (const state of states) {
      const { port } = webRepository([
        {
          advanceJson: {
            ...advanceJson,
            overridable: false,
            pauseReason: null,
            pausedAt: null,
            state,
          },
          outcome: "loaded",
        },
      ]);
      await expect(
        port.loadAutonomousSourcingAdvance(actor, ids.role),
      ).resolves.toMatchObject({ view: { state } });
    }
    for (const [pauseReason, overridable] of [
      ["role_inactive", false],
      ["role_brain_not_approved", false],
      ["monthly_cap_reached", false],
      ["targets_exhausted", false],
      ["queue_full", true],
      ["low_approval", true],
    ] as const) {
      const { port } = webRepository([
        {
          advanceJson: { ...advanceJson, overridable, pauseReason },
          outcome: "loaded",
        },
      ]);
      await expect(
        port.loadAutonomousSourcingAdvance(actor, ids.role),
      ).resolves.toMatchObject({ view: { overridable, pauseReason } });
    }
    for (const runNowBlocker of [
      "not_enabled",
      "paused",
      "role_inactive",
      "role_brain_not_approved",
      "company_brain_missing",
      "seniority_band_missing",
      "cycle_active",
      "sourcing_search_active",
      "monthly_cap_reached",
      "no_target_companies",
      "too_few_decisions",
      "waiting_for_learning",
    ]) {
      const { port } = webRepository([
        { advanceJson: { ...advanceJson, runNowBlocker }, outcome: "loaded" },
      ]);
      await expect(
        port.loadAutonomousSourcingAdvance(actor, ids.role),
      ).resolves.toMatchObject({ view: { runNowBlocker } });
    }
  });

  it("reads a Role that is switched off", async () => {
    const { port } = webRepository([
      {
        advanceJson: {
          ...advanceJson,
          decisionsSinceCycle: null,
          enabled: false,
          latestCycle: null,
          lockVersion: 0,
          overridable: false,
          pauseReason: null,
          pausedAt: null,
          runNowBlocker: "not_enabled",
          state: "not_enabled",
          undecidedTotal: 0,
        },
        outcome: "loaded",
      },
    ]);
    await expect(
      port.loadAutonomousSourcingAdvance(actor, ids.role),
    ).resolves.toMatchObject({
      view: { enabled: false, lockVersion: 0, state: "not_enabled" },
    });
  });

  it("returns the two refusals with nothing else", async () => {
    for (const outcome of ["actor_forbidden", "role_not_found"] as const) {
      const { port } = webRepository([{ advanceJson: null, outcome }]);
      expect(await port.loadAutonomousSourcingAdvance(actor, ids.role)).toEqual(
        { outcome },
      );
    }
  });

  it("rejects unknown outcomes, extra keys and every contradiction", async () => {
    const view = (change: Record<string, unknown>) => [
      { advanceJson: { ...advanceJson, ...change }, outcome: "loaded" },
    ];
    const bad: unknown[] = [
      [],
      [loaded, loaded],
      [{ ...loaded, extra: 1 }],
      [{ advanceJson: null, outcome: "loaded" }],
      [{ advanceJson, outcome: "actor_forbidden" }],
      [{ advanceJson: null, outcome: "missing" }],
      view({ extra: 1 }),
      view({ enabled: "yes" }),
      view({ state: "sleeping" }),
      view({ pauseReason: "queue_over_limit" }),
      view({ runNowBlocker: "queue_full" }),
      // The settings table pauses only a Role that is on, and records when.
      view({ pausedAt: null }),
      view({ pauseReason: null }),
      view({ enabled: false, state: "not_enabled" }),
      // Resume lifts exactly the queue and the approval pauses.
      view({ overridable: false }),
      view({ overridable: true, pauseReason: "role_inactive" }),
      // A stored pause is the state.
      view({ state: "waiting_for_decisions" }),
      view({
        overridable: false,
        pauseReason: null,
        pausedAt: null,
        state: "not_enabled",
      }),
      view({
        enabled: false,
        overridable: false,
        pauseReason: null,
        pausedAt: null,
        state: "starting",
      }),
      view({ lockVersion: -1 }),
      view({ lockVersion: 1.5 }),
      view({ undecidedTotal: -1 }),
      view({ queueLimit: 0 }),
      view({ queueLimit: 10_001 }),
      view({ decisionBatchMin: 0 }),
      view({ decisionBatchMin: 101 }),
      view({ decisionsSinceCycle: -1 }),
      view({ decisionsSinceCycle: undefined }),
      view({ monthResetsAt: "next month" }),
      // The week's reset and time zone are always there and well formed.
      view({ weekResetsAt: "next monday" }),
      view({ weekResetsAt: undefined }),
      view({ weekTimeZone: "" }),
      view({ weekTimeZone: "x".repeat(65) }),
      view({ weekTimeZone: "Nowhere/Land" }),
      view({ weekTimeZone: undefined }),
      view({ weekTimeZone: 7 }),
      // A hold is a pause that Resume does not lift.
      view({ overridable: true, pauseReason: "member_paused" }),
      view({ overridable: true, pauseReason: "weekly_target_met" }),
      view({ pauseReason: "weekly_target_met", state: "starting" }),
      view({ pausedAt: "soon" }),
      view({ latestCycle: { ...advanceJson.latestCycle, extra: 1 } }),
      view({ latestCycle: { ...advanceJson.latestCycle, cycleNumber: 0 } }),
      view({ latestCycle: { ...advanceJson.latestCycle, requiredPercent: 0 } }),
      view({
        latestCycle: { ...advanceJson.latestCycle, requiredPercent: 101 },
      }),
      view({ latestCycle: { ...advanceJson.latestCycle, waiting: -1 } }),
      view({ latestCycle: { cycleNumber: 1 } }),
    ];
    for (const rows of bad) {
      await expect(
        webRepository(rows).port.loadAutonomousSourcingAdvance(actor, ids.role),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("refuses an actor or Role that is not a UUID before it reaches the database", async () => {
    for (const [who, role] of [
      [{ ...actor, actorMemberId: "nope" }, ids.role],
      [{ ...actor, actorAuthUserId: "nope" }, ids.role],
      [actor, "nope"],
    ] as const) {
      const { execute, port } = webRepository([loaded]);
      await expect(
        port.loadAutonomousSourcingAdvance(who, role),
      ).rejects.toThrow("database unavailable");
      expect(execute).not.toHaveBeenCalled();
    }
  });

  it("reports a database fault as the adapter's error", async () => {
    const execute = vi
      .fn<AutonomousSourcingAdvanceQueryExecutor>()
      .mockRejectedValue(new Error("connection lost"));
    const port = createAutonomousSourcingAdvanceRepository(execute, error);
    await expect(
      port.loadAutonomousSourcingAdvance(actor, ids.role),
    ).rejects.toThrow("database unavailable");
  });
});

describe("autonomous sourcing resume", () => {
  const command: ResumeAutonomousSourcingCommand = {
    ...actor,
    correlationId: ids.correlation,
    expectedLockVersion: 4,
    idempotencyKey: ids.key,
    roleId: ids.role,
  };
  const resumed = { lockVersion: 5, outcome: "resumed", wasReplayed: false };

  it("passes every operand in order and returns the lock version it wrote", async () => {
    const { execute, port } = webRepository([resumed]);
    expect(await port.resumeAutonomousSourcing(command)).toEqual(resumed);
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.member,
      ids.user,
      ids.role,
      4,
      ids.key,
      ids.correlation,
    ]);
    const text = (execute.mock.calls[0]?.[0] as readonly string[]).join("?");
    expect(text).toContain("private.resume_autonomous_sourcing(");
    expect(text).toContain("?::pg_catalog.int8");
  });

  it("sends identifiers in lowercase", async () => {
    const { execute, port } = webRepository([resumed]);
    await port.resumeAutonomousSourcing({
      ...command,
      roleId: ids.role.toUpperCase(),
    });
    expect(execute.mock.calls[0]?.[3]).toBe(ids.role);
  });

  it("reads a bigint lock version", async () => {
    const { port } = webRepository([{ ...resumed, lockVersion: BigInt(5) }]);
    expect(await port.resumeAutonomousSourcing(command)).toEqual(resumed);
  });

  it("returns a replay and every refusal", async () => {
    expect(
      await webRepository([
        { lockVersion: 5, outcome: "replayed", wasReplayed: true },
      ]).port.resumeAutonomousSourcing(command),
    ).toEqual({ lockVersion: 5, outcome: "replayed", wasReplayed: true });
    for (const outcome of [
      "not_paused",
      "not_overridable",
      "not_enabled",
      "state_conflict",
      "idempotency_conflict",
    ]) {
      const row = { lockVersion: 7, outcome, wasReplayed: false };
      expect(
        await webRepository([row]).port.resumeAutonomousSourcing(command),
      ).toEqual(row);
    }
    for (const outcome of [
      "actor_forbidden",
      "invalid_request",
      "role_not_found",
    ]) {
      const row = { lockVersion: null, outcome, wasReplayed: false };
      expect(
        await webRepository([row]).port.resumeAutonomousSourcing(command),
      ).toEqual(row);
    }
  });

  it("reads a Role with no settings row, which has no lock version, as not enabled", async () => {
    const row = {
      lockVersion: null,
      outcome: "not_enabled",
      wasReplayed: false,
    };
    expect(
      await webRepository([row]).port.resumeAutonomousSourcing(command),
    ).toEqual(row);
  });

  it("rejects unknown outcomes and contradictory rows", async () => {
    const bad: unknown[] = [
      [],
      [resumed, resumed],
      [{ ...resumed, extra: 1 }],
      [{ ...resumed, outcome: "lifted" }],
      [{ ...resumed, outcome: "replayed" }],
      [{ ...resumed, wasReplayed: true }],
      [{ ...resumed, lockVersion: null }],
      [{ ...resumed, lockVersion: -1 }],
      [{ ...resumed, lockVersion: "5" }],
      [{ lockVersion: 5, outcome: "actor_forbidden", wasReplayed: false }],
      [{ lockVersion: 5, outcome: "role_not_found", wasReplayed: false }],
      [{ lockVersion: null, outcome: "not_paused", wasReplayed: false }],
    ];
    for (const rows of bad) {
      await expect(
        webRepository(rows).port.resumeAutonomousSourcing(command),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("refuses a malformed command before it reaches the database", async () => {
    for (const bad of [
      { ...command, actorMemberId: "nope" },
      { ...command, actorAuthUserId: "nope" },
      { ...command, roleId: "nope" },
      { ...command, idempotencyKey: "nope" },
      { ...command, correlationId: "nope" },
      { ...command, expectedLockVersion: -1 },
      { ...command, expectedLockVersion: 1.5 },
      { ...command, expectedLockVersion: Number.MAX_SAFE_INTEGER + 1 },
    ]) {
      const { execute, port } = webRepository([resumed]);
      await expect(port.resumeAutonomousSourcing(bad)).rejects.toThrow(
        "database unavailable",
      );
      expect(execute).not.toHaveBeenCalled();
    }
  });

  it("reports a database fault as the adapter's error", async () => {
    const execute = vi
      .fn<AutonomousSourcingAdvanceQueryExecutor>()
      .mockRejectedValue(new Error("connection lost"));
    const port = createAutonomousSourcingAdvanceRepository(execute, error);
    await expect(port.resumeAutonomousSourcing(command)).rejects.toThrow(
      "database unavailable",
    );
  });
});

describe("autonomous sourcing advance worker doors", () => {
  const visit = (change: Record<string, unknown> = {}) => ({
    clearedReason: null,
    cycleId: null,
    outboxEventId: null,
    outcome: "waiting",
    state: "waiting_for_decisions",
    ...change,
  });
  const started = visit({
    cycleId: ids.cycle,
    outboxEventId: ids.outbox,
    outcome: "started",
    state: "waiting_for_cycle",
  });
  const call = { correlationId: ids.correlation, roleId: ids.role };

  it("lists the switched-on Roles, with the limit as an int4", async () => {
    const { execute, port } = workerRepository([
      { roleId: ids.role },
      { roleId: ids.secondRole },
    ]);
    expect(await port.listAutonomousSourcingRolesToAdvance(200)).toEqual([
      ids.role,
      ids.secondRole,
    ]);
    expect(execute.mock.calls[0]?.slice(1)).toEqual([200]);
    const text = (execute.mock.calls[0]?.[0] as readonly string[]).join("?");
    expect(text).toContain(
      "private.list_autonomous_sourcing_roles_to_advance(\n              ?::pg_catalog.int4) as listed",
    );
  });

  it("lists nothing when nothing is switched on", async () => {
    expect(
      await workerRepository([]).port.listAutonomousSourcingRolesToAdvance(500),
    ).toEqual([]);
  });

  it("rejects a list that is not in id order, repeats a Role, holds an extra key or is too long", async () => {
    const bad: unknown[] = [
      [{ roleId: ids.secondRole }, { roleId: ids.role }],
      [{ roleId: ids.role }, { roleId: ids.role }],
      [{ extra: 1, roleId: ids.role }],
      [{ roleId: "nope" }],
      [{ roleId: null }],
      Array.from({ length: 501 }, (_, n) => ({
        roleId: `00000000-0000-4000-8000-${String(n + 1).padStart(12, "0")}`,
      })),
    ];
    for (const rows of bad) {
      await expect(
        workerRepository(rows).port.listAutonomousSourcingRolesToAdvance(500),
      ).rejects.toThrow("database unavailable");
    }
    await expect(
      workerRepository([
        { roleId: ids.role },
        { roleId: ids.secondRole },
      ]).port.listAutonomousSourcingRolesToAdvance(1),
    ).rejects.toThrow("database unavailable");
  });

  it("refuses a limit that is not a positive whole number before it reaches the database", async () => {
    for (const limit of [0, -1, 1.5, Number.NaN]) {
      const { execute, port } = workerRepository([]);
      await expect(
        port.listAutonomousSourcingRolesToAdvance(limit),
      ).rejects.toThrow("database unavailable");
      expect(execute).not.toHaveBeenCalled();
    }
  });

  it("visits one Role and returns what the visit did", async () => {
    const { execute, port } = workerRepository([started]);
    expect(await port.advanceAutonomousSourcingRole(call)).toEqual(started);
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.role,
      ids.correlation,
    ]);
    const text = (execute.mock.calls[0]?.[0] as readonly string[]).join("?");
    expect(text).toContain("private.advance_autonomous_sourcing_role_v2(");
  });

  it("returns every outcome with its state", async () => {
    for (const row of [
      visit(),
      visit({ clearedReason: "queue_full" }),
      visit({ state: "waiting_for_target_list_build" }),
      visit({ state: "waiting_for_sourcing_run" }),
      visit({ state: "waiting_for_learning" }),
      visit({ state: "company_brain_missing" }),
      visit({ state: "seniority_band_missing" }),
      visit({ state: "waiting_for_cycle" }),
      { ...started, clearedReason: "targets_exhausted" },
      visit({ outcome: "paused", state: "paused" }),
      visit({ outcome: "not_enabled", state: "not_enabled" }),
      visit({ outcome: "busy", state: null }),
      visit({ outcome: "not_found", state: null }),
    ]) {
      expect(
        await workerRepository([row]).port.advanceAutonomousSourcingRole(call),
      ).toEqual(row);
    }
  });

  it("rejects unknown outcomes and contradictory rows", async () => {
    const bad: unknown[] = [
      [],
      [started, started],
      [{ ...started, extra: 1 }],
      [visit({ outcome: "queued" })],
      [visit({ state: "sleeping" })],
      [visit({ state: null })],
      [visit({ clearedReason: "queue_over_limit" })],
      [{ ...started, state: "waiting_for_decisions" }],
      [{ ...started, cycleId: null }],
      [{ ...started, outboxEventId: null }],
      [{ ...started, cycleId: "nope" }],
      [visit({ cycleId: ids.cycle })],
      [visit({ outboxEventId: ids.outbox })],
      [visit({ outcome: "paused", state: "waiting_for_cycle" })],
      [
        visit({
          clearedReason: "queue_full",
          outcome: "paused",
          state: "paused",
        }),
      ],
      [visit({ outcome: "not_enabled", state: "paused" })],
      [visit({ outcome: "busy", state: "paused" })],
      [visit({ clearedReason: "queue_full", outcome: "busy", state: null })],
      [visit({ outcome: "not_found", state: "not_enabled" })],
    ];
    for (const rows of bad) {
      await expect(
        workerRepository(rows).port.advanceAutonomousSourcingRole(call),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("refuses a Role or correlation id that is not a UUID before it reaches the database", async () => {
    for (const bad of [
      { ...call, roleId: "nope" },
      { ...call, correlationId: "nope" },
    ]) {
      const { execute, port } = workerRepository([started]);
      await expect(port.advanceAutonomousSourcingRole(bad)).rejects.toThrow(
        "database unavailable",
      );
      expect(execute).not.toHaveBeenCalled();
    }
  });

  it("reports a database fault as the adapter's error", async () => {
    const execute = vi
      .fn<AutonomousSourcingAdvanceQueryExecutor>()
      .mockRejectedValue(new Error("connection lost"));
    const port = createAutonomousSourcingAdvanceWorkerRepository(
      execute,
      error,
    );
    await expect(port.advanceAutonomousSourcingRole(call)).rejects.toThrow(
      "database unavailable",
    );
    await expect(port.listAutonomousSourcingRolesToAdvance(10)).rejects.toThrow(
      "database unavailable",
    );
  });
});

describe("autonomous sourcing advance runtime authority", () => {
  beforeEach(() => vi.clearAllMocks());

  const url =
    "postgresql://provena_web_login:synthetic@127.0.0.1:55922/postgres?sslmode=disable";
  const resume: ResumeAutonomousSourcingCommand = {
    ...actor,
    correlationId: ids.correlation,
    expectedLockVersion: 1,
    idempotencyKey: ids.key,
    roleId: ids.role,
  };

  it("keeps the web doors to the web runtime and the cron's doors to the worker runtime", async () => {
    for (const runtime of [
      "worker",
      "worker-readiness",
      "web-readiness",
    ] as const) {
      const database = createDatabase(url, { runtime });
      await expect(
        database.loadAutonomousSourcingAdvance(actor, ids.role),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await expect(
        database.resumeAutonomousSourcing(resume),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await database.close();
    }
    for (const runtime of [
      "web",
      "web-readiness",
      "worker-readiness",
    ] as const) {
      const database = createDatabase(url, { runtime });
      await expect(
        database.listAutonomousSourcingRolesToAdvance(10),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await expect(
        database.advanceAutonomousSourcingRole({
          correlationId: ids.correlation,
          roleId: ids.role,
        }),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await database.close();
    }
    expect(prisma.query).not.toHaveBeenCalled();
  });

  it("keeps every door unavailable on a closed handle", async () => {
    const web = createDatabase(url, { runtime: "web" });
    await web.close();
    await expect(
      web.loadAutonomousSourcingAdvance(actor, ids.role),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(web.resumeAutonomousSourcing(resume)).rejects.toBeInstanceOf(
      RuntimeDatabaseError,
    );
    const worker = createDatabase(url, { runtime: "worker" });
    await worker.close();
    await expect(
      worker.listAutonomousSourcingRolesToAdvance(10),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      worker.advanceAutonomousSourcingRole({
        correlationId: ids.correlation,
        roleId: ids.role,
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    expect(prisma.query).not.toHaveBeenCalled();
  });
});
