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

import type { SetAutonomousSourcingMonthlyCapCommand } from "@provena/application";
import {
  createAutonomousSourcingActivityRepository,
  type AutonomousSourcingActivityQueryExecutor,
} from "../src/autonomous-sourcing-activity-repository.js";
import { createDatabase, RuntimeDatabaseError } from "../src/client.ts";

const ids = {
  correlation: "44444444-4444-4444-8444-444444444444",
  cycle: "11111111-1111-4111-8111-111111111111",
  cycleTwo: "22222222-2222-4222-8222-222222222222",
  key: "33333333-3333-4333-8333-333333333333",
  member: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  role: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  rowOne: "55555555-5555-4555-8555-555555555555",
  rowTwo: "66666666-6666-4666-8666-666666666666",
  rowThree: "77777777-7777-4777-8777-777777777777",
  user: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
};
const actor = { actorAuthUserId: ids.user, actorMemberId: ids.member };
const error = () => new Error("database unavailable");

const cost = (
  chargedMicroUsd: number,
  knownMicroUsd = chargedMicroUsd,
  unknownCount = 0,
) => ({ chargedMicroUsd, knownMicroUsd, unknownCount });
const zero = cost(0);

const settingsJson = {
  effectiveCapMicroUsd: 500_000_000,
  enabled: true,
  hasSettings: true,
  lockVersion: 3,
  monthlyCapMicroUsd: null,
  pauseReason: null,
  policyMonthlyCapMicroUsd: 500_000_000,
};
const cycleJson = (overrides: Record<string, unknown> = {}) => ({
  completedAt: null,
  counts: {
    approved: 3,
    companiesPlanned: 7,
    judged: 23,
    profilesFound: 60,
    queued: 20,
    rejectSamples: 3,
    rejected: 6,
    searched: 4,
    waiting: 14,
  },
  createdAt: "2026-11-22T13:05:05.616365+00:00",
  cycleId: ids.cycle,
  cycleNumber: 2,
  failureReason: null,
  spend: {
    ai: cost(245_000, 105_000, 4),
    callsInFlight: 3,
    chargedMicroUsd: 324_000,
    exa: cost(79_000, 25_000, 5),
  },
  startedAt: "2026-11-22T13:05:06.000000+00:00",
  status: "reviewing",
  stopReason: null,
  trigger: "switch_on",
  ...overrides,
});
const monthJson = {
  capReached: false,
  inFlightMicroUsd: 64_000,
  monthResetsAt: "2026-12-01T00:00:00+00:00",
  monthStartsAt: "2026-11-01T00:00:00+00:00",
  parts: {
    companyChecks: { ai: null, count: 2, exa: cost(17_000, 9_000, 1) },
    cycles: {
      ai: cost(245_000, 105_000, 4),
      count: 1,
      exa: cost(79_000, 25_000, 5),
    },
    learningRuns: { ai: cost(90_000, 40_000, 1), count: 1, exa: null },
    targetListBuilds: {
      ai: cost(55_000, 25_000, 1),
      count: 2,
      exa: cost(13_000, 7_000, 1),
    },
  },
  spentMicroUsd: 499_000,
};
const otherJson = [
  {
    ai: cost(25_000),
    createdAt: "2026-11-22T13:00:00.000000+00:00",
    exa: cost(13_000, 7_000, 1),
    id: ids.rowOne,
    kind: "target_list_build",
    status: "completed",
  },
  {
    ai: null,
    createdAt: "2026-11-22T12:00:00.000000+00:00",
    exa: cost(9_000),
    id: ids.rowTwo,
    kind: "company_check",
    status: "resolved",
  },
  {
    ai: cost(90_000, 40_000, 1),
    createdAt: "2026-11-22T11:00:00.000000+00:00",
    exa: null,
    id: ids.rowThree,
    kind: "learning_run",
    status: "failed",
  },
];
const row = (overrides: Record<string, unknown> = {}) => ({
  cyclesJson: [cycleJson()],
  cyclesTruncated: false,
  monthJson,
  otherJson,
  otherTruncated: false,
  outcome: "loaded",
  settingsJson,
  ...overrides,
});

function repository(rows: unknown) {
  const execute = vi
    .fn<AutonomousSourcingActivityQueryExecutor>()
    .mockResolvedValue(rows);
  return {
    execute,
    port: createAutonomousSourcingActivityRepository(execute, error),
  };
}

async function refuses(overrides: Record<string, unknown>) {
  const { port } = repository([row(overrides)]);
  await expect(
    port.loadAutonomousSourcingActivity(actor, ids.role),
  ).rejects.toThrow("database unavailable");
}

describe("autonomous sourcing activity read", () => {
  it("reads the settings, the month, the cycles and the spend outside them", async () => {
    const { execute, port } = repository([row()]);

    const result = await port.loadAutonomousSourcingActivity(actor, ids.role);

    expect(result.outcome).toBe("loaded");
    if (result.outcome !== "loaded") return;
    expect(result.view.settings).toEqual(settingsJson);
    expect(result.view.month).toEqual({
      capReached: false,
      inFlightMicroUsd: 64_000,
      parts: monthJson.parts,
      resetsAt: new Date("2026-12-01T00:00:00.000Z"),
      spentMicroUsd: 499_000,
      startsAt: new Date("2026-11-01T00:00:00.000Z"),
    });
    expect(result.view.cycles).toEqual([
      {
        ...cycleJson(),
        createdAt: new Date("2026-11-22T13:05:05.616Z"),
        completedAt: null,
        startedAt: new Date("2026-11-22T13:05:06.000Z"),
      },
    ]);
    expect(result.view.cyclesTruncated).toBe(false);
    expect(result.view.other.map((item) => item.kind)).toEqual([
      "target_list_build",
      "company_check",
      "learning_run",
    ]);
    expect(result.view.other[1]).toEqual({
      ai: null,
      createdAt: new Date("2026-11-22T12:00:00.000Z"),
      exa: cost(9_000),
      id: ids.rowTwo,
      kind: "company_check",
      status: "resolved",
    });
    expect(result.view.otherTruncated).toBe(false);
    expect(execute).toHaveBeenCalledOnce();
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.member,
      ids.user,
      ids.role,
    ]);
    const text = (execute.mock.calls[0]?.[0] as readonly string[]).join("?");
    expect(text).toContain(
      "private.load_autonomous_sourcing_activity(\n            ?::pg_catalog.uuid, ?::pg_catalog.uuid,\n            ?::pg_catalog.uuid) as loaded",
    );
  });

  it("reads a Role that was never switched on with no cycles", async () => {
    const { port } = repository([
      row({
        cyclesJson: [],
        monthJson: {
          ...monthJson,
          parts: {
            companyChecks: { ai: null, count: 0, exa: zero },
            cycles: { ai: zero, count: 0, exa: zero },
            learningRuns: { ai: zero, count: 0, exa: null },
            targetListBuilds: { ai: zero, count: 0, exa: zero },
          },
          spentMicroUsd: 0,
        },
        otherJson: [],
        settingsJson: {
          ...settingsJson,
          enabled: false,
          hasSettings: false,
          lockVersion: 0,
        },
      }),
    ]);
    await expect(
      port.loadAutonomousSourcingActivity(actor, ids.role),
    ).resolves.toMatchObject({
      outcome: "loaded",
      view: {
        cycles: [],
        other: [],
        settings: { enabled: false, hasSettings: false, lockVersion: 0 },
      },
    });
  });

  it("reads the Role's own cap and every pause reason, a stop reason and a failure", async () => {
    for (const pauseReason of [
      "role_inactive",
      "role_brain_not_approved",
      "monthly_cap_reached",
      "targets_exhausted",
      "queue_full",
      "low_approval",
    ]) {
      const { port } = repository([
        row({
          settingsJson: {
            ...settingsJson,
            effectiveCapMicroUsd: 50_000_000,
            monthlyCapMicroUsd: 50_000_000,
            pauseReason,
          },
        }),
      ]);
      await expect(
        port.loadAutonomousSourcingActivity(actor, ids.role),
      ).resolves.toMatchObject({
        view: { settings: { monthlyCapMicroUsd: 50_000_000, pauseReason } },
      });
    }
    const { port } = repository([
      row({
        cyclesJson: [
          cycleJson({
            completedAt: "2026-11-22T14:00:00.000000+00:00",
            status: "completed",
            stopReason: "monthly_cap_reached",
          }),
          cycleJson({
            completedAt: "2026-11-21T14:00:00.000000+00:00",
            cycleId: ids.cycleTwo,
            cycleNumber: 1,
            failureReason: "cycle_failed",
            status: "failed",
          }),
        ],
      }),
    ]);
    await expect(
      port.loadAutonomousSourcingActivity(actor, ids.role),
    ).resolves.toMatchObject({
      view: {
        cycles: [
          { status: "completed", stopReason: "monthly_cap_reached" },
          { failureReason: "cycle_failed", status: "failed" },
        ],
      },
    });
  });

  it("answers the two refusals with no data", async () => {
    for (const outcome of ["actor_forbidden", "role_not_found"] as const) {
      const { port } = repository([
        {
          cyclesJson: null,
          cyclesTruncated: null,
          monthJson: null,
          otherJson: null,
          otherTruncated: null,
          outcome,
          settingsJson: null,
        },
      ]);
      await expect(
        port.loadAutonomousSourcingActivity(actor, ids.role),
      ).resolves.toEqual({ outcome });
    }
  });

  it("refuses a refusal that carries data, an unknown outcome and a shape it does not know", async () => {
    const carrying = repository([
      { ...row(), outcome: "actor_forbidden" },
    ]).port;
    await expect(
      carrying.loadAutonomousSourcingActivity(actor, ids.role),
    ).rejects.toThrow("database unavailable");
    const unknown = repository([{ ...row(), outcome: "unavailable" }]).port;
    await expect(
      unknown.loadAutonomousSourcingActivity(actor, ids.role),
    ).rejects.toThrow("database unavailable");
    for (const rows of [
      [],
      [row(), row()],
      [{ ...row(), extra: true }],
      [{ ...row(), otherTruncated: undefined }],
    ]) {
      await expect(
        repository(rows).port.loadAutonomousSourcingActivity(actor, ids.role),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("fails closed when a key is added or missing anywhere in the document", async () => {
    await refuses({ settingsJson: { ...settingsJson, extra: 1 } });
    await refuses({
      settingsJson: { ...settingsJson, effectiveCapMicroUsd: undefined },
    });
    await refuses({ monthJson: { ...monthJson, extra: 1 } });
    await refuses({
      monthJson: {
        ...monthJson,
        parts: { ...monthJson.parts, extra: monthJson.parts.cycles },
      },
    });
    await refuses({
      monthJson: {
        ...monthJson,
        parts: {
          ...monthJson.parts,
          cycles: { ...monthJson.parts.cycles, extra: 1 },
        },
      },
    });
    await refuses({ cyclesJson: [{ ...cycleJson(), extra: 1 }] });
    await refuses({
      cyclesJson: [cycleJson({ counts: { ...cycleJson().counts, extra: 1 } })],
    });
    await refuses({
      cyclesJson: [cycleJson({ spend: { ...cycleJson().spend, extra: 1 } })],
    });
    await refuses({ otherJson: [{ ...otherJson[0], extra: 1 }] });
    await refuses({
      otherJson: [{ ...otherJson[0], exa: { ...cost(1), extra: 1 } }],
    });
  });

  it("fails closed on a value outside its closed set", async () => {
    await refuses({ cyclesJson: [cycleJson({ status: "paused" })] });
    await refuses({ cyclesJson: [cycleJson({ trigger: "cron" })] });
    await refuses({
      cyclesJson: [
        cycleJson({
          completedAt: "2026-11-22T14:00:00.000000+00:00",
          status: "completed",
          stopReason: "out_of_cheese",
        }),
      ],
    });
    await refuses({
      settingsJson: { ...settingsJson, pauseReason: "tired" },
    });
    await refuses({ otherJson: [{ ...otherJson[0], kind: "refund" }] });
    await refuses({
      otherJson: [{ ...otherJson[0], status: "resolved" }],
    });
    await refuses({
      otherJson: [{ ...otherJson[1], status: "completed" }],
    });
    await refuses({
      otherJson: [{ ...otherJson[2], status: "dispatching" }],
    });
  });

  it("fails closed when a cycle's search and agent costs do not add up to its cost", async () => {
    await refuses({
      cyclesJson: [
        cycleJson({
          spend: { ...cycleJson().spend, chargedMicroUsd: 324_001 },
        }),
      ],
    });
  });

  it("fails closed when a known cost is more than the amount the cap counted", async () => {
    await refuses({
      cyclesJson: [
        cycleJson({
          spend: {
            ...cycleJson().spend,
            ai: cost(245_000, 245_001, 4),
            chargedMicroUsd: 324_000,
          },
        }),
      ],
    });
    await refuses({
      otherJson: [{ ...otherJson[1], exa: cost(9_000, 9_001) }],
    });
  });

  it("fails closed when the month's sources do not add up to the number the paid doors read", async () => {
    await refuses({ monthJson: { ...monthJson, spentMicroUsd: 499_001 } });
    await refuses({ monthJson: { ...monthJson, spentMicroUsd: 498_999 } });
  });

  it("fails closed when a source has the wrong kinds of cost", async () => {
    for (const [source, change] of [
      ["companyChecks", { ai: cost(1) }],
      ["companyChecks", { exa: null }],
      ["learningRuns", { exa: cost(1) }],
      ["learningRuns", { ai: null }],
      ["cycles", { ai: null }],
      ["targetListBuilds", { exa: null }],
    ] as const) {
      await refuses({
        monthJson: {
          ...monthJson,
          parts: {
            ...monthJson.parts,
            [source]: { ...monthJson.parts[source], ...change },
          },
        },
      });
    }
  });

  it("fails closed when an outside-cycle row has the wrong kinds of cost", async () => {
    await refuses({ otherJson: [{ ...otherJson[1], ai: cost(1) }] });
    await refuses({ otherJson: [{ ...otherJson[1], exa: null }] });
    await refuses({ otherJson: [{ ...otherJson[2], exa: cost(1) }] });
    await refuses({ otherJson: [{ ...otherJson[2], ai: null }] });
    await refuses({ otherJson: [{ ...otherJson[0], ai: null }] });
  });

  it("fails closed on settings a Role with no row cannot have", async () => {
    await refuses({
      settingsJson: { ...settingsJson, hasSettings: false, lockVersion: 0 },
    });
    await refuses({
      settingsJson: {
        ...settingsJson,
        enabled: false,
        hasSettings: false,
        lockVersion: 2,
      },
    });
    await refuses({
      settingsJson: {
        ...settingsJson,
        effectiveCapMicroUsd: 50_000_000,
        enabled: false,
        hasSettings: false,
        lockVersion: 0,
        monthlyCapMicroUsd: 50_000_000,
      },
    });
    await refuses({
      settingsJson: {
        ...settingsJson,
        enabled: false,
        pauseReason: "queue_full",
      },
    });
  });

  it("fails closed when the effective cap is not the Role's cap or else the policy's", async () => {
    await refuses({
      settingsJson: { ...settingsJson, effectiveCapMicroUsd: 400_000_000 },
    });
    await refuses({
      settingsJson: {
        ...settingsJson,
        effectiveCapMicroUsd: 500_000_000,
        monthlyCapMicroUsd: 50_000_000,
      },
    });
    await refuses({
      settingsJson: { ...settingsJson, monthlyCapMicroUsd: 0 },
    });
  });

  it("fails closed on a cycle that breaks the cycles table's own rules", async () => {
    await refuses({
      cyclesJson: [cycleJson({ stopReason: "monthly_cap_reached" })],
    });
    await refuses({
      cyclesJson: [cycleJson({ failureReason: "cycle_failed" })],
    });
    await refuses({
      cyclesJson: [
        cycleJson({ completedAt: "2026-11-22T14:00:00.000000+00:00" }),
      ],
    });
    await refuses({ cyclesJson: [cycleJson({ status: "completed" })] });
    await refuses({
      cyclesJson: [
        cycleJson({
          completedAt: "2026-11-22T14:00:00.000000+00:00",
          failureReason: "",
          status: "failed",
        }),
      ],
    });
    await refuses({ cyclesJson: [cycleJson({ cycleNumber: 0 })] });
    await refuses({ cyclesJson: [cycleJson({ cycleId: "not-a-uuid" })] });
    await refuses({
      cyclesJson: [
        cycleJson({ counts: { ...cycleJson().counts, waiting: -1 } }),
      ],
    });
    await refuses({ cyclesJson: [cycleJson({ createdAt: "yesterday" })] });
  });

  it("fails closed on lists that are out of order, repeat a cycle, or are cut without being full", async () => {
    await refuses({
      cyclesJson: [
        cycleJson({ cycleNumber: 1 }),
        cycleJson({ cycleId: ids.cycleTwo, cycleNumber: 2 }),
      ],
    });
    await refuses({
      cyclesJson: [cycleJson(), cycleJson({ cycleId: ids.cycleTwo })],
    });
    await refuses({ cyclesTruncated: true });
    await refuses({ otherTruncated: true });
    await refuses({ otherJson: [otherJson[1], otherJson[0]] });
    await refuses({ otherJson: [otherJson[0], otherJson[0]] });
    await refuses({ cyclesJson: "[]" });
    await refuses({ otherJson: null });
    await refuses({ cyclesTruncated: "false" });
  });

  it("reads a full list that says there are more", async () => {
    const cycles = Array.from({ length: 100 }, (_, index) => {
      const number = 100 - index;
      const uuid = `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
      return cycleJson({
        completedAt: "2026-11-22T14:00:00.000000+00:00",
        cycleId: uuid,
        cycleNumber: number,
        status: "completed",
      });
    });
    const { port } = repository([
      row({ cyclesJson: cycles, cyclesTruncated: true }),
    ]);
    const result = await port.loadAutonomousSourcingActivity(actor, ids.role);
    expect(result).toMatchObject({
      outcome: "loaded",
      view: { cyclesTruncated: true },
    });
    if (result.outcome === "loaded")
      expect(result.view.cycles).toHaveLength(100);
    const tooMany = repository([
      row({ cyclesJson: [...cycles, cycleJson({ cycleNumber: 0 })] }),
    ]).port;
    await expect(
      tooMany.loadAutonomousSourcingActivity(actor, ids.role),
    ).rejects.toThrow("database unavailable");
  });

  it("refuses a malformed identifier before any query", async () => {
    const { execute, port } = repository([row()]);
    await expect(
      port.loadAutonomousSourcingActivity(actor, "not-a-uuid"),
    ).rejects.toThrow("database unavailable");
    await expect(
      port.loadAutonomousSourcingActivity(
        { ...actor, actorMemberId: "not-a-uuid" },
        ids.role,
      ),
    ).rejects.toThrow("database unavailable");
    await expect(
      port.loadAutonomousSourcingActivity(
        { ...actor, actorAuthUserId: "" },
        ids.role,
      ),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });

  it("answers an unavailable database with the runtime's own error, never a partial view", async () => {
    const execute = vi
      .fn<AutonomousSourcingActivityQueryExecutor>()
      .mockRejectedValue(new Error("connection reset"));
    const port = createAutonomousSourcingActivityRepository(execute, error);
    await expect(
      port.loadAutonomousSourcingActivity(actor, ids.role),
    ).rejects.toThrow("database unavailable");
  });
});

const command = (
  overrides: Partial<SetAutonomousSourcingMonthlyCapCommand> = {},
): SetAutonomousSourcingMonthlyCapCommand => ({
  ...actor,
  correlationId: ids.correlation,
  expectedLockVersion: 3,
  idempotencyKey: ids.key,
  monthlyCapMicroUsd: 50_000_000,
  roleId: ids.role,
  ...overrides,
});
const capRow = (overrides: Record<string, unknown> = {}) => ({
  effectiveCapMicroUsd: 50_000_000,
  lockVersion: 4,
  monthlyCapMicroUsd: 50_000_000,
  outcome: "saved",
  pauseDeferred: false,
  pauseReason: null,
  wasReplayed: false,
  ...overrides,
});
const bareRow = (outcome: string) => ({
  effectiveCapMicroUsd: null,
  lockVersion: null,
  monthlyCapMicroUsd: null,
  outcome,
  pauseDeferred: false,
  pauseReason: null,
  wasReplayed: false,
});

describe("autonomous sourcing monthly cap", () => {
  it("sets the cap with exactly the typed arguments and reads the answer", async () => {
    const { execute, port } = repository([capRow()]);

    await expect(
      port.setAutonomousSourcingMonthlyCap(command()),
    ).resolves.toEqual({
      effectiveCapMicroUsd: 50_000_000,
      lockVersion: 4,
      monthlyCapMicroUsd: 50_000_000,
      outcome: "saved",
      pauseDeferred: false,
      pauseReason: null,
      wasReplayed: false,
    });
    expect(execute).toHaveBeenCalledOnce();
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.member,
      ids.user,
      ids.role,
      50_000_000,
      3,
      ids.key,
      ids.correlation,
    ]);
    const text = (execute.mock.calls[0]?.[0] as readonly string[]).join("?");
    expect(text).toContain(
      "private.set_autonomous_sourcing_monthly_cap(\n            ?::pg_catalog.uuid, ?::pg_catalog.uuid,\n            ?::pg_catalog.uuid,\n            ?::pg_catalog.int8,\n            ?::pg_catalog.int8,\n            ?::pg_catalog.uuid,\n            ?::pg_catalog.uuid) as capped",
    );
  });

  it("sends the policy's cap as null and lowercases identifiers", async () => {
    const { execute, port } = repository([
      capRow({ effectiveCapMicroUsd: 500_000_000, monthlyCapMicroUsd: null }),
    ]);
    await expect(
      port.setAutonomousSourcingMonthlyCap(
        command({
          actorMemberId: ids.member.toUpperCase(),
          monthlyCapMicroUsd: null,
        }),
      ),
    ).resolves.toMatchObject({ monthlyCapMicroUsd: null });
    expect(execute.mock.calls[0]?.slice(1, 5)).toEqual([
      ids.member,
      ids.user,
      ids.role,
      null,
    ]);
  });

  it("reads a pause, a clearing, a deferral and a replay", async () => {
    const paused = repository([
      capRow({ outcome: "paused", pauseReason: "monthly_cap_reached" }),
    ]).port;
    await expect(
      paused.setAutonomousSourcingMonthlyCap(command()),
    ).resolves.toMatchObject({
      outcome: "paused",
      pauseReason: "monthly_cap_reached",
    });
    const cleared = repository([capRow({ outcome: "unpaused" })]).port;
    await expect(
      cleared.setAutonomousSourcingMonthlyCap(command()),
    ).resolves.toMatchObject({ outcome: "unpaused", pauseReason: null });
    const deferred = repository([capRow({ pauseDeferred: true })]).port;
    await expect(
      deferred.setAutonomousSourcingMonthlyCap(command()),
    ).resolves.toMatchObject({ outcome: "saved", pauseDeferred: true });
    const replayed = repository([
      capRow({ outcome: "replayed", wasReplayed: true }),
    ]).port;
    await expect(
      replayed.setAutonomousSourcingMonthlyCap(command()),
    ).resolves.toMatchObject({ outcome: "replayed", wasReplayed: true });
  });

  it("reads the refusals that know the Role's settings and the ones that do not", async () => {
    for (const outcome of [
      "unchanged",
      "state_conflict",
      "idempotency_conflict",
    ]) {
      const { port } = repository([capRow({ outcome, lockVersion: 9 })]);
      await expect(
        port.setAutonomousSourcingMonthlyCap(command()),
      ).resolves.toMatchObject({ lockVersion: 9, outcome });
    }
    const { port } = repository([
      capRow({
        effectiveCapMicroUsd: 500_000_000,
        lockVersion: 0,
        monthlyCapMicroUsd: null,
        outcome: "not_switched_on",
      }),
    ]);
    await expect(
      port.setAutonomousSourcingMonthlyCap(command()),
    ).resolves.toMatchObject({ lockVersion: 0, outcome: "not_switched_on" });
    for (const outcome of [
      "actor_forbidden",
      "invalid_request",
      "role_not_found",
    ]) {
      await expect(
        repository([bareRow(outcome)]).port.setAutonomousSourcingMonthlyCap(
          command(),
        ),
      ).resolves.toEqual({ ...bareRow(outcome) });
    }
  });

  it("fails closed on an outcome, a shape or a combination it does not know", async () => {
    const refusals: readonly unknown[] = [
      [],
      [capRow(), capRow()],
      [capRow({ outcome: "done" })],
      [{ ...capRow(), extra: 1 }],
      [capRow({ wasReplayed: true })],
      [capRow({ outcome: "replayed" })],
      [capRow({ outcome: "paused", pauseReason: null })],
      [capRow({ outcome: "unpaused", pauseReason: "monthly_cap_reached" })],
      [
        capRow({
          outcome: "paused",
          pauseDeferred: true,
          pauseReason: "queue_full",
        }),
      ],
      [capRow({ pauseReason: "tired" })],
      [capRow({ effectiveCapMicroUsd: 40_000_000 })],
      [
        capRow({
          monthlyCapMicroUsd: 1_500_000,
          effectiveCapMicroUsd: 1_500_000,
        }),
      ],
      [capRow({ lockVersion: null })],
      [capRow({ effectiveCapMicroUsd: null })],
      [capRow({ outcome: "not_switched_on", lockVersion: 2 })],
      [
        capRow({
          outcome: "not_switched_on",
          lockVersion: 0,
          pauseReason: "queue_full",
        }),
      ],
      [{ ...bareRow("actor_forbidden"), lockVersion: 1 }],
      [{ ...bareRow("invalid_request"), effectiveCapMicroUsd: 1 }],
      [{ ...bareRow("role_not_found"), pauseDeferred: true }],
    ];
    for (const rows of refusals) {
      await expect(
        repository(rows).port.setAutonomousSourcingMonthlyCap(command()),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("refuses a bad command before any query", async () => {
    const { execute, port } = repository([capRow()]);
    const bad: readonly Partial<SetAutonomousSourcingMonthlyCapCommand>[] = [
      { roleId: "not-a-uuid" },
      { actorMemberId: "" },
      { actorAuthUserId: "not-a-uuid" },
      { idempotencyKey: "not-a-uuid" },
      { correlationId: "not-a-uuid" },
      { expectedLockVersion: -1 },
      { expectedLockVersion: 1.5 },
      { monthlyCapMicroUsd: 1_500_000 },
      { monthlyCapMicroUsd: 0 },
      { monthlyCapMicroUsd: 10_001_000_000 },
    ];
    for (const change of bad) {
      await expect(
        port.setAutonomousSourcingMonthlyCap(command(change)),
      ).rejects.toThrow("database unavailable");
    }
    expect(execute).not.toHaveBeenCalled();
  });

  it("answers an unavailable database with the runtime's own error", async () => {
    const execute = vi
      .fn<AutonomousSourcingActivityQueryExecutor>()
      .mockRejectedValue(new Error("connection reset"));
    const port = createAutonomousSourcingActivityRepository(execute, error);
    await expect(
      port.setAutonomousSourcingMonthlyCap(command()),
    ).rejects.toThrow("database unavailable");
  });
});

describe("autonomous sourcing activity runtime guard", () => {
  beforeEach(() => {
    prisma.disconnect.mockClear();
    prisma.query.mockReset();
  });

  it("serves the web runtime only and not a closed database", async () => {
    prisma.query.mockResolvedValue([capRow()]);
    const web = createDatabase("postgresql://web.invalid/db", {
      runtime: "web",
    });
    await expect(
      web.setAutonomousSourcingMonthlyCap(command()),
    ).resolves.toMatchObject({ outcome: "saved" });
    prisma.query.mockResolvedValue([row()]);
    await expect(
      web.loadAutonomousSourcingActivity(actor, ids.role),
    ).resolves.toMatchObject({ outcome: "loaded" });
    await web.close();
    await expect(
      web.loadAutonomousSourcingActivity(actor, ids.role),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.setAutonomousSourcingMonthlyCap(command()),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);

    const worker = createDatabase("postgresql://worker.invalid/db", {
      runtime: "worker",
    });
    await expect(
      worker.loadAutonomousSourcingActivity(actor, ids.role),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      worker.setAutonomousSourcingMonthlyCap(command()),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await worker.close();
  });
});
