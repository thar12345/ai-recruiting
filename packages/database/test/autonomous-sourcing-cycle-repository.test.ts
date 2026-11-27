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

import type {
  RecordAutonomousSourcingTargetLookupCommand,
  RequestAutonomousSourcingCycleCommand,
} from "@provena/application";
import {
  createAutonomousSourcingCycleRepository,
  createAutonomousSourcingCycleWorkerRepository,
  type AutonomousSourcingCycleQueryExecutor,
} from "../src/autonomous-sourcing-cycle-repository.js";
import { createDatabase, RuntimeDatabaseError } from "../src/client.ts";

const ids = {
  claimToken: "22222222-2222-4222-8222-222222222222",
  company: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  correlation: "44444444-4444-4444-8444-444444444444",
  cycle: "11111111-1111-4111-8111-111111111111",
  key: "33333333-3333-4333-8333-333333333333",
  lookup: "77777777-7777-4777-8777-777777777777",
  member: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  outbox: "66666666-6666-4666-8666-666666666666",
  policy: "a5000000-0000-4000-8000-000000000001",
  role: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  secondTarget: "88888888-8888-4888-8888-888888888888",
  target: "55555555-5555-4555-8555-555555555555",
  user: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  version: "99999999-9999-4999-8999-999999999999",
};
const actor = { actorAuthUserId: ids.user, actorMemberId: ids.member };
const error = () => new Error("database unavailable");

const roleJson = {
  companyId: ids.company,
  companyName: "Alpha Co",
  enabled: true,
  pauseReason: null,
  roleId: ids.role,
  roleTitle: "Staff Engineer",
  startBlocker: null,
};
const cycleJson = {
  completedAt: null,
  costMicroUsd: 13_800,
  cycleId: ids.cycle,
  cycleNumber: 2,
  failureReason: null,
  roleBrainVersionId: ids.version,
  startedAt: "2026-11-19T17:00:00.123456+00:00",
  status: "planning",
  stopReason: null,
  trigger: "manual",
};
const spendJson = {
  cycleCapMicroUsd: 75_000_000,
  monthSpendMicroUsd: 13_800,
  monthlyCapMicroUsd: 500_000_000,
  policyVersionId: ids.policy,
};
const identified = {
  domain: "stripe.com",
  lookupCostMicroUsd: 6_800,
  name: "Stripe",
  sourceText: "Stripe, payments",
  status: "queued",
  statusReason: null,
  targetCompanyId: ids.target,
};
const notFound = {
  domain: null,
  lookupCostMicroUsd: 7_000,
  name: "Quill Data",
  sourceText: "Quill Data",
  status: "not_found",
  statusReason: "no_match",
  targetCompanyId: ids.secondTarget,
};
const loaded = {
  cycleJson,
  outcome: "loaded",
  roleJson,
  spendJson,
  targetsJson: [identified, notFound],
  targetsTruncated: false,
};

function webRepository(rows: unknown) {
  const execute = vi
    .fn<AutonomousSourcingCycleQueryExecutor>()
    .mockResolvedValue(rows);
  return {
    execute,
    port: createAutonomousSourcingCycleRepository(execute, error),
  };
}
function workerRepository(rows: unknown) {
  const execute = vi
    .fn<AutonomousSourcingCycleQueryExecutor>()
    .mockResolvedValue(rows);
  return {
    execute,
    port: createAutonomousSourcingCycleWorkerRepository(execute, error),
  };
}

describe("autonomous sourcing Role read", () => {
  it("reads the Role, its latest cycle, its spend and its companies", async () => {
    const { execute, port } = webRepository([loaded]);

    expect(await port.loadAutonomousSourcingRole(actor, ids.role)).toEqual({
      outcome: "loaded",
      view: {
        cycle: {
          ...cycleJson,
          completedAt: null,
          startedAt: new Date("2026-11-19T17:00:00.123Z"),
        },
        role: roleJson,
        spend: spendJson,
        targets: [identified, notFound],
        targetsTruncated: false,
      },
    });
    expect(execute).toHaveBeenCalledOnce();
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.member,
      ids.user,
      ids.role,
    ]);
  });

  it("reads a Role that has never run a cycle, with a start blocker", async () => {
    const { port } = webRepository([
      {
        ...loaded,
        cycleJson: null,
        roleJson: { ...roleJson, enabled: false, startBlocker: "not_enabled" },
        targetsJson: [],
      },
    ]);
    const result = await port.loadAutonomousSourcingRole(actor, ids.role);
    expect(result).toMatchObject({
      outcome: "loaded",
      view: {
        cycle: null,
        role: { startBlocker: "not_enabled" },
        targets: [],
      },
    });
  });

  it("reads every closed start blocker and a failed and a completed cycle", async () => {
    for (const startBlocker of [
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
    ]) {
      const { port } = webRepository([
        { ...loaded, roleJson: { ...roleJson, startBlocker } },
      ]);
      await expect(
        port.loadAutonomousSourcingRole(actor, ids.role),
      ).resolves.toMatchObject({ view: { role: { startBlocker } } });
    }
    const ended = {
      ...cycleJson,
      completedAt: "2026-11-19T17:05:00+00:00",
      status: "completed",
      stopReason: "provider_rate_limited",
    };
    const failed = {
      ...cycleJson,
      completedAt: "2026-11-19T17:05:00+00:00",
      failureReason: "workflow_retries_exhausted",
      status: "failed",
    };
    const personaStops = [
      "persona_prompt_unavailable",
      "persona_agent_unavailable",
      "persona_budget_exhausted",
      "sourcing_search_active",
      "search_budget_exhausted",
      "judge_prompt_unavailable",
      "judge_unavailable",
      "judge_budget_exhausted",
    ].map((stopReason) => ({ ...ended, stopReason }));
    for (const cycle of [ended, failed, ...personaStops]) {
      const { port } = webRepository([{ ...loaded, cycleJson: cycle }]);
      await expect(
        port.loadAutonomousSourcingRole(actor, ids.role),
      ).resolves.toMatchObject({
        view: { cycle: { completedAt: new Date("2026-11-19T17:05:00Z") } },
      });
    }
  });

  it("returns the refusals without a view", async () => {
    for (const outcome of ["actor_forbidden", "role_not_found"] as const) {
      const { port } = webRepository([
        {
          cycleJson: null,
          outcome,
          roleJson: null,
          spendJson: null,
          targetsJson: null,
          targetsTruncated: null,
        },
      ]);
      expect(await port.loadAutonomousSourcingRole(actor, ids.role)).toEqual({
        outcome,
      });
    }
  });

  it("rejects extra or missing keys, unknown values and shapes the door cannot produce", async () => {
    const withTarget = (override: Record<string, unknown>) => ({
      ...loaded,
      targetsJson: [{ ...identified, ...override }],
    });
    const bad: unknown[] = [
      [],
      [loaded, loaded],
      [{ ...loaded, extra: 1 }],
      [{ outcome: "loaded" }],
      [{ ...loaded, outcome: "refused" }],
      [{ ...loaded, targetsJson: "[]" }],
      [{ ...loaded, targetsTruncated: "false" }],
      [{ ...loaded, targetsTruncated: true }],
      [{ ...loaded, roleJson: { ...roleJson, extra: 1 } }],
      [{ ...loaded, roleJson: { ...roleJson, startBlocker: "made_up" } }],
      [{ ...loaded, roleJson: { ...roleJson, pauseReason: "made_up" } }],
      [
        {
          ...loaded,
          roleJson: { ...roleJson, enabled: false, pauseReason: "queue_full" },
        },
      ],
      [{ ...loaded, roleJson: { ...roleJson, roleId: "nope" } }],
      [{ ...loaded, roleJson: { ...roleJson, roleTitle: "" } }],
      [{ ...loaded, cycleJson: { ...cycleJson, status: "running" } }],
      [{ ...loaded, cycleJson: { ...cycleJson, trigger: "auto" } }],
      [
        {
          ...loaded,
          cycleJson: { ...cycleJson, stopReason: "provider_rate_limited" },
        },
      ],
      [{ ...loaded, cycleJson: { ...cycleJson, failureReason: "x" } }],
      [
        {
          ...loaded,
          cycleJson: {
            ...cycleJson,
            stopReason: "made_up",
            status: "completed",
          },
        },
      ],
      [
        {
          ...loaded,
          cycleJson: { ...cycleJson, completedAt: "2026-11-19T17:05:00Z" },
        },
      ],
      [
        {
          ...loaded,
          cycleJson: { ...cycleJson, status: "completed", completedAt: null },
        },
      ],
      [{ ...loaded, cycleJson: { ...cycleJson, costMicroUsd: -1 } }],
      [{ ...loaded, cycleJson: { ...cycleJson, cycleNumber: 0 } }],
      [{ ...loaded, cycleJson: { ...cycleJson, startedAt: "yesterday" } }],
      [{ ...loaded, spendJson: { ...spendJson, extra: 1 } }],
      [{ ...loaded, spendJson: { ...spendJson, monthlyCapMicroUsd: 0 } }],
      [{ ...loaded, cycleJson: null }],
      [withTarget({ status: "paid" })],
      [withTarget({ statusReason: "made_up", status: "not_found" })],
      [withTarget({ statusReason: "no_match" })],
      [withTarget({ domain: "" })],
      [withTarget({ name: "" })],
      [withTarget({ sourceText: "" })],
      [withTarget({ lookupCostMicroUsd: -1 })],
      [withTarget({ extra: 1 })],
      [{ ...loaded, targetsJson: [identified, identified] }],
      [
        {
          ...loaded,
          targetsJson: Array.from({ length: 201 }, (_, index) => ({
            ...identified,
            targetCompanyId: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
          })),
        },
      ],
      [{ ...loaded, outcome: "actor_forbidden" }],
    ];
    for (const rows of bad) {
      await expect(
        webRepository(rows).port.loadAutonomousSourcingRole(actor, ids.role),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("accepts a list cut at exactly 200 companies that says so", async () => {
    const targets = Array.from({ length: 200 }, (_, index) => ({
      ...identified,
      targetCompanyId: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    }));
    const { port } = webRepository([
      { ...loaded, targetsJson: targets, targetsTruncated: true },
    ]);
    await expect(
      port.loadAutonomousSourcingRole(actor, ids.role),
    ).resolves.toMatchObject({ view: { targetsTruncated: true } });
  });

  it("refuses an actor or Role that is not a UUID before it reaches the database", async () => {
    for (const [who, role] of [
      [{ ...actor, actorMemberId: "nope" }, ids.role],
      [{ ...actor, actorAuthUserId: "nope" }, ids.role],
      [actor, "nope"],
    ] as const) {
      const { execute, port } = webRepository([loaded]);
      await expect(port.loadAutonomousSourcingRole(who, role)).rejects.toThrow(
        "database unavailable",
      );
      expect(execute).not.toHaveBeenCalled();
    }
  });

  it("reports a database fault as the adapter's error", async () => {
    const execute = vi
      .fn<AutonomousSourcingCycleQueryExecutor>()
      .mockRejectedValue(new Error("connection lost"));
    const port = createAutonomousSourcingCycleRepository(execute, error);
    await expect(
      port.loadAutonomousSourcingRole(actor, ids.role),
    ).rejects.toThrow("database unavailable");
  });
});

describe("autonomous sourcing cycle request", () => {
  const command: RequestAutonomousSourcingCycleCommand = {
    ...actor,
    correlationId: ids.correlation,
    idempotencyKey: ids.key,
    roleId: ids.role,
  };
  const requested = {
    cycleId: ids.cycle,
    cycleNumber: 1,
    decisionBatchMin: 10,
    decisionsSinceCycle: 12,
    outboxEventId: ids.outbox,
    outcome: "requested",
    wasReplayed: false,
  };
  const refusal = (outcome: string) => ({
    cycleId: null,
    cycleNumber: null,
    decisionBatchMin: null,
    decisionsSinceCycle: null,
    outboxEventId: null,
    outcome,
    wasReplayed: false,
  });

  it("passes every operand in order and returns the cycle it wrote", async () => {
    const { execute, port } = webRepository([requested]);
    expect(await port.requestAutonomousSourcingCycle(command)).toEqual(
      requested,
    );
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.member,
      ids.user,
      ids.role,
      ids.key,
      ids.correlation,
    ]);
  });

  it("sends identifiers in lowercase", async () => {
    const { execute, port } = webRepository([requested]);
    await port.requestAutonomousSourcingCycle({
      ...command,
      roleId: ids.role.toUpperCase(),
    });
    expect(execute.mock.calls[0]?.[3]).toBe(ids.role);
  });

  it("returns a replay with the first answer's ids", async () => {
    const { port } = webRepository([
      {
        ...requested,
        decisionsSinceCycle: null,
        outcome: "replayed",
        wasReplayed: true,
      },
    ]);
    expect(await port.requestAutonomousSourcingCycle(command)).toEqual({
      ...requested,
      decisionsSinceCycle: null,
      outcome: "replayed",
      wasReplayed: true,
    });
  });

  it("calls the second request door, which counts the decisions", async () => {
    const { execute, port } = webRepository([requested]);
    await port.requestAutonomousSourcingCycle(command);
    const text = (execute.mock.calls[0]?.[0] as readonly string[]).join("?");
    expect(text).toContain("private.request_autonomous_sourcing_cycle_v3(");
    expect(text).not.toContain("private.request_autonomous_sourcing_cycle_v2(");
    expect(text).toContain(
      'requested.decisions_since_cycle as "decisionsSinceCycle"',
    );
    expect(text).toContain(
      'requested.decision_batch_min as "decisionBatchMin"',
    );
  });

  it("reports how many decisions a Member still needs", async () => {
    const tooFew = {
      ...refusal("too_few_decisions"),
      decisionBatchMin: 10,
      decisionsSinceCycle: 9,
    };
    const { port } = webRepository([tooFew]);
    expect(await port.requestAutonomousSourcingCycle(command)).toEqual(tooFew);
  });

  it("reports a learning run in flight, with the decisions counted or not", async () => {
    for (const row of [
      {
        ...refusal("waiting_for_learning"),
        decisionBatchMin: 10,
        decisionsSinceCycle: 80,
      },
      {
        ...refusal("waiting_for_learning"),
        decisionBatchMin: 10,
        decisionsSinceCycle: null,
      },
    ]) {
      const { port } = webRepository([row]);
      expect(await port.requestAutonomousSourcingCycle(command)).toEqual(row);
    }
  });

  it("returns every refusal with no cycle", async () => {
    for (const outcome of [
      "actor_forbidden",
      "invalid_request",
      "role_not_found",
      "idempotency_conflict",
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
      "waiting_for_learning",
    ]) {
      const { port } = webRepository([refusal(outcome)]);
      expect(await port.requestAutonomousSourcingCycle(command)).toEqual(
        refusal(outcome),
      );
    }
  });

  it("rejects unknown outcomes and contradictory rows", async () => {
    const bad: unknown[] = [
      [],
      [requested, requested],
      [{ ...requested, extra: 1 }],
      [{ ...requested, outcome: "queued" }],
      [{ ...requested, outcome: "replayed" }],
      [{ ...requested, wasReplayed: true }],
      [{ ...requested, cycleId: null }],
      [{ ...requested, cycleNumber: 0 }],
      [{ ...requested, outboxEventId: "nope" }],
      [{ ...refusal("cycle_active"), cycleId: ids.cycle }],
      [{ ...refusal("cycle_active"), outboxEventId: ids.outbox }],
      [{ ...refusal("cycle_active"), wasReplayed: true }],
      [refusal("too_few_decisions")],
      [
        {
          ...refusal("too_few_decisions"),
          decisionBatchMin: 10,
          decisionsSinceCycle: 10,
        },
      ],
      [
        {
          ...refusal("too_few_decisions"),
          decisionBatchMin: null,
          decisionsSinceCycle: 3,
        },
      ],
      [{ ...requested, decisionsSinceCycle: -1 }],
      [{ ...requested, decisionBatchMin: 0 }],
      [{ ...requested, decisionBatchMin: 101 }],
      [{ ...requested, decisionsSinceCycle: "12" }],
      [{ ...requested, decisionsSinceCycle: undefined }],
    ];
    for (const rows of bad) {
      await expect(
        webRepository(rows).port.requestAutonomousSourcingCycle(command),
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
    ]) {
      const { execute, port } = webRepository([requested]);
      await expect(port.requestAutonomousSourcingCycle(bad)).rejects.toThrow(
        "database unavailable",
      );
      expect(execute).not.toHaveBeenCalled();
    }
  });

  it("reports a database fault as the adapter's error", async () => {
    const execute = vi
      .fn<AutonomousSourcingCycleQueryExecutor>()
      .mockRejectedValue(new Error("connection lost"));
    const port = createAutonomousSourcingCycleRepository(execute, error);
    await expect(port.requestAutonomousSourcingCycle(command)).rejects.toThrow(
      "database unavailable",
    );
  });
});

describe("autonomous sourcing cycle worker doors", () => {
  const claimed = {
    claimToken: ids.claimToken,
    companyId: ids.company,
    cycleId: ids.cycle,
    leaseExpiresAt: new Date("2026-11-19T17:11:00.000Z"),
    outcome: "claimed",
    pendingLookupsJson: [{ queryText: "Stripe", targetCompanyId: ids.target }],
    roleId: ids.role,
  };
  const empty = {
    claimToken: null,
    companyId: null,
    cycleId: null,
    leaseExpiresAt: null,
    outcome: "not_found",
    pendingLookupsJson: null,
    roleId: null,
  };

  describe("claim", () => {
    it("reads the claim with its lease and the companies still to look up", async () => {
      const { execute, port } = workerRepository([claimed]);
      expect(await port.claimAutonomousSourcingCycle(ids.cycle)).toEqual({
        claimToken: ids.claimToken,
        companyId: ids.company,
        cycleId: ids.cycle,
        leaseExpiresAt: "2026-11-19T17:11:00.000Z",
        outcome: "claimed",
        pendingLookups: [{ queryText: "Stripe", targetCompanyId: ids.target }],
        roleId: ids.role,
      });
      expect(execute.mock.calls[0]?.slice(1)).toEqual([ids.cycle]);
    });

    it("reads busy with the lease end, stale and not found", async () => {
      expect(
        await workerRepository([
          {
            ...empty,
            cycleId: ids.cycle,
            leaseExpiresAt: new Date("2026-11-19T17:11:00Z"),
            outcome: "busy",
          },
        ]).port.claimAutonomousSourcingCycle(ids.cycle),
      ).toEqual({ outcome: "busy", retryAt: "2026-11-19T17:11:00.000Z" });
      expect(
        await workerRepository([
          { ...empty, cycleId: ids.cycle, outcome: "stale" },
        ]).port.claimAutonomousSourcingCycle(ids.cycle),
      ).toEqual({ outcome: "stale" });
      expect(
        await workerRepository([empty]).port.claimAutonomousSourcingCycle(
          ids.cycle,
        ),
      ).toEqual({ outcome: "not_found" });
    });

    it("rejects shapes the door cannot produce", async () => {
      const bad: unknown[] = [
        [],
        [claimed, claimed],
        [{ ...claimed, extra: 1 }],
        [{ ...claimed, outcome: "reclaimed" }],
        [{ ...claimed, claimToken: null }],
        [{ ...claimed, leaseExpiresAt: "tomorrow" }],
        [{ ...claimed, pendingLookupsJson: null }],
        [
          {
            ...claimed,
            pendingLookupsJson: [
              { queryText: "", targetCompanyId: ids.target },
            ],
          },
        ],
        [
          {
            ...claimed,
            pendingLookupsJson: [
              { queryText: "x".repeat(201), targetCompanyId: ids.target },
            ],
          },
        ],
        [
          {
            ...claimed,
            pendingLookupsJson: [{ queryText: "x", targetCompanyId: "nope" }],
          },
        ],
        [{ ...claimed, pendingLookupsJson: [{ queryText: "x" }] }],
        [
          {
            ...claimed,
            pendingLookupsJson: [
              { queryText: "a", targetCompanyId: ids.target },
              { queryText: "b", targetCompanyId: ids.target },
            ],
          },
        ],
        [
          {
            ...claimed,
            pendingLookupsJson: Array.from({ length: 51 }, (_, index) => ({
              queryText: "x",
              targetCompanyId: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
            })),
          },
        ],
        [{ ...empty, outcome: "busy", cycleId: ids.cycle }],
        [
          {
            ...empty,
            outcome: "busy",
            cycleId: ids.cycle,
            leaseExpiresAt: new Date(),
            claimToken: ids.claimToken,
          },
        ],
        [{ ...empty, outcome: "stale" }],
        [
          {
            ...empty,
            outcome: "stale",
            cycleId: ids.cycle,
            leaseExpiresAt: new Date(),
          },
        ],
        [{ ...empty, cycleId: ids.cycle }],
      ];
      for (const rows of bad) {
        await expect(
          workerRepository(rows).port.claimAutonomousSourcingCycle(ids.cycle),
        ).rejects.toThrow("database unavailable");
      }
    });

    it("refuses a cycle that is not a UUID before it reaches the database", async () => {
      const { execute, port } = workerRepository([claimed]);
      await expect(port.claimAutonomousSourcingCycle("nope")).rejects.toThrow(
        "database unavailable",
      );
      expect(execute).not.toHaveBeenCalled();
    });
  });

  describe("begin", () => {
    const command = {
      claimToken: ids.claimToken,
      cycleId: ids.cycle,
      skipReason: null,
      targetCompanyId: ids.target,
    } as const;

    it("passes every operand and returns the admitted lookup", async () => {
      const { execute, port } = workerRepository([
        { lookupId: ids.lookup, outcome: "admitted" },
      ]);
      expect(await port.beginAutonomousSourcingTargetLookup(command)).toEqual({
        lookupId: ids.lookup,
        outcome: "admitted",
      });
      expect(execute.mock.calls[0]?.slice(1)).toEqual([
        ids.cycle,
        ids.claimToken,
        ids.target,
        null,
      ]);
    });

    it("sends a query refusal as the skip reason", async () => {
      const { execute, port } = workerRepository([
        { lookupId: null, outcome: "skipped" },
      ]);
      expect(
        await port.beginAutonomousSourcingTargetLookup({
          ...command,
          skipReason: "query_refused",
        }),
      ).toEqual({ outcome: "skipped" });
      expect(execute.mock.calls[0]?.[4]).toBe("query_refused");
    });

    it("reads every closed refusal", async () => {
      for (const outcome of [
        "already_dispatched",
        "stale",
        "not_found",
        "invalid_request",
        "not_enabled",
        "role_inactive",
        "cycle_cap_reached",
        "monthly_cap_reached",
      ] as const) {
        expect(
          await workerRepository([
            { lookupId: null, outcome },
          ]).port.beginAutonomousSourcingTargetLookup(command),
        ).toEqual({ outcome });
      }
    });

    it("rejects shapes the door cannot produce and malformed commands", async () => {
      for (const rows of [
        [],
        [{ lookupId: ids.lookup, outcome: "admitted", extra: 1 }],
        [{ lookupId: null, outcome: "admitted" }],
        [{ lookupId: ids.lookup, outcome: "stale" }],
        [{ lookupId: null, outcome: "paid" }],
      ]) {
        await expect(
          workerRepository(rows).port.beginAutonomousSourcingTargetLookup(
            command,
          ),
        ).rejects.toThrow("database unavailable");
      }
      for (const bad of [
        { ...command, cycleId: "nope" },
        { ...command, claimToken: "nope" },
        { ...command, targetCompanyId: "nope" },
        { ...command, skipReason: "other" as unknown as "query_refused" },
      ]) {
        const { execute, port } = workerRepository([
          { lookupId: null, outcome: "stale" },
        ]);
        await expect(
          port.beginAutonomousSourcingTargetLookup(bad),
        ).rejects.toThrow("database unavailable");
        expect(execute).not.toHaveBeenCalled();
      }
    });
  });

  describe("record", () => {
    const command: RecordAutonomousSourcingTargetLookupCommand = {
      costMicroUsd: 6_800,
      costReported: true,
      domain: "stripe.com",
      errorCode: null,
      lookupId: ids.lookup,
      name: "Stripe",
      outcome: "resolved",
      providerCompanyId: "exa-stripe",
    };

    it("passes every operand in order", async () => {
      const { execute, port } = workerRepository([{ outcome: "recorded" }]);
      expect(await port.recordAutonomousSourcingTargetLookup(command)).toEqual({
        outcome: "recorded",
      });
      expect(execute.mock.calls[0]?.slice(1)).toEqual([
        ids.lookup,
        "resolved",
        "exa-stripe",
        "Stripe",
        "stripe.com",
        6_800,
        true,
        null,
      ]);
    });

    it("reads every closed outcome", async () => {
      for (const outcome of [
        "recorded",
        "late_cost_recorded",
        "unchanged",
        "invalid_request",
        "not_found",
      ] as const) {
        expect(
          await workerRepository([
            { outcome },
          ]).port.recordAutonomousSourcingTargetLookup(command),
        ).toEqual({ outcome });
      }
    });

    it("sends a failure with its code and no company", async () => {
      const { execute, port } = workerRepository([{ outcome: "recorded" }]);
      await port.recordAutonomousSourcingTargetLookup({
        ...command,
        costMicroUsd: 0,
        costReported: false,
        domain: null,
        errorCode: "provider_timeout",
        name: null,
        outcome: "ambiguous",
        providerCompanyId: null,
      });
      expect(execute.mock.calls[0]?.slice(1)).toEqual([
        ids.lookup,
        "ambiguous",
        null,
        null,
        null,
        0,
        false,
        "provider_timeout",
      ]);
    });

    it("rejects shapes the door cannot produce", async () => {
      for (const rows of [
        [],
        [{ outcome: "recorded" }, { outcome: "recorded" }],
        [{ outcome: "recorded", extra: 1 }],
        [{ outcome: "saved" }],
      ]) {
        await expect(
          workerRepository(rows).port.recordAutonomousSourcingTargetLookup(
            command,
          ),
        ).rejects.toThrow("database unavailable");
      }
    });

    it("refuses malformed operands before they reach the database", async () => {
      for (const bad of [
        { ...command, lookupId: "nope" },
        { ...command, outcome: "paid" as unknown as "resolved" },
        { ...command, errorCode: "made_up" as unknown as null },
        { ...command, errorCode: "lookup_interrupted" as unknown as null },
        { ...command, costMicroUsd: -1 },
        { ...command, costMicroUsd: 1_000_000_001 },
        { ...command, costMicroUsd: 1.5 },
        { ...command, costReported: "yes" as unknown as boolean },
        { ...command, providerCompanyId: "x".repeat(65) },
        { ...command, providerCompanyId: " " },
        { ...command, domain: "d".repeat(254) },
        { ...command, name: "n".repeat(501) },
      ]) {
        const { execute, port } = workerRepository([{ outcome: "recorded" }]);
        await expect(
          port.recordAutonomousSourcingTargetLookup(bad),
        ).rejects.toThrow("database unavailable");
        expect(execute).not.toHaveBeenCalled();
      }
    });
  });

  describe("release, finalize, fail and dead-letter", () => {
    it("reads the release outcomes and sends both identifiers", async () => {
      for (const outcome of ["released", "stale", "invalid_state"] as const) {
        const { execute, port } = workerRepository([{ outcome }]);
        expect(
          await port.releaseAutonomousSourcingCycle({
            claimToken: ids.claimToken,
            cycleId: ids.cycle,
          }),
        ).toEqual({ outcome });
        expect(execute.mock.calls[0]?.slice(1)).toEqual([
          ids.cycle,
          ids.claimToken,
        ]);
      }
      await expect(
        workerRepository([
          { outcome: "gone" },
        ]).port.releaseAutonomousSourcingCycle({
          claimToken: ids.claimToken,
          cycleId: ids.cycle,
        }),
      ).rejects.toThrow("database unavailable");
    });

    const counts = {
      pendingCount: 0,
      resolvedCount: 1,
      targetsCount: 3,
      unresolvedCount: 2,
    };
    const none = {
      pendingCount: null,
      resolvedCount: null,
      targetsCount: null,
      unresolvedCount: null,
    };

    it("reads the counts of a finalized cycle and sends the stop reason", async () => {
      const { execute, port } = workerRepository([
        { ...counts, outcome: "completed" },
      ]);
      expect(
        await port.finalizeAutonomousSourcingCycle({
          claimToken: ids.claimToken,
          cycleId: ids.cycle,
          stopReason: "monthly_cap_reached",
        }),
      ).toEqual({ ...counts, outcome: "completed" });
      expect(execute.mock.calls[0]?.slice(1)).toEqual([
        ids.cycle,
        ids.claimToken,
        "monthly_cap_reached",
      ]);
      expect(
        await workerRepository([
          { ...counts, outcome: "replayed" },
        ]).port.finalizeAutonomousSourcingCycle({
          claimToken: ids.claimToken,
          cycleId: ids.cycle,
          stopReason: null,
        }),
      ).toEqual({ ...counts, outcome: "replayed" });
      for (const outcome of [
        "stale",
        "invalid_state",
        "invalid_request",
      ] as const) {
        expect(
          await workerRepository([
            { ...none, outcome },
          ]).port.finalizeAutonomousSourcingCycle({
            claimToken: ids.claimToken,
            cycleId: ids.cycle,
            stopReason: null,
          }),
        ).toEqual({ outcome });
      }
    });

    it("rejects finalize rows the door cannot produce and a bad stop reason", async () => {
      const command = {
        claimToken: ids.claimToken,
        cycleId: ids.cycle,
        stopReason: null,
      } as const;
      for (const rows of [
        [],
        [{ ...counts, outcome: "completed", extra: 1 }],
        [{ ...counts, outcome: "done" }],
        [{ ...counts, outcome: "completed", targetsCount: -1 }],
        [{ ...counts, outcome: "completed", targetsCount: 2 }],
        [{ ...counts, outcome: "stale" }],
        [{ ...none, outcome: "completed" }],
      ]) {
        await expect(
          workerRepository(rows).port.finalizeAutonomousSourcingCycle(command),
        ).rejects.toThrow("database unavailable");
      }
      const { execute, port } = workerRepository([
        { ...counts, outcome: "completed" },
      ]);
      await expect(
        port.finalizeAutonomousSourcingCycle({
          ...command,
          stopReason: "made_up" as unknown as "not_enabled",
        }),
      ).rejects.toThrow("database unavailable");
      expect(execute).not.toHaveBeenCalled();
    });

    it("reads the fail outcomes, sends the code and refuses an unknown one", async () => {
      for (const outcome of ["failed", "stale", "invalid_request"] as const) {
        const { execute, port } = workerRepository([{ outcome }]);
        expect(
          await port.failAutonomousSourcingCycle({
            claimToken: ids.claimToken,
            cycleId: ids.cycle,
            errorCode: "provider_credits_exhausted",
          }),
        ).toEqual({ outcome });
        expect(execute.mock.calls[0]?.slice(1)).toEqual([
          ids.cycle,
          ids.claimToken,
          "provider_credits_exhausted",
        ]);
      }
      const { execute, port } = workerRepository([{ outcome: "failed" }]);
      await expect(
        port.failAutonomousSourcingCycle({
          claimToken: ids.claimToken,
          cycleId: ids.cycle,
          errorCode:
            "workflow_retries_exhausted" as unknown as "provider_not_entitled",
        }),
      ).rejects.toThrow("database unavailable");
      expect(execute).not.toHaveBeenCalled();
    });

    it("reads the dead-letter outcomes, including a busy lease with its end", async () => {
      for (const outcome of [
        "dead_lettered",
        "replayed",
        "not_found",
      ] as const) {
        expect(
          await workerRepository([
            { outcome, retryAt: null },
          ]).port.deadLetterAutonomousSourcingCycle(ids.cycle),
        ).toEqual({ outcome });
      }
      expect(
        await workerRepository([
          { outcome: "busy", retryAt: new Date("2026-11-19T17:11:00Z") },
        ]).port.deadLetterAutonomousSourcingCycle(ids.cycle),
      ).toEqual({ outcome: "busy", retryAt: "2026-11-19T17:11:00.000Z" });
      for (const rows of [
        [],
        [{ outcome: "busy", retryAt: null }],
        [{ outcome: "dead_lettered", retryAt: new Date() }],
        [{ outcome: "buried", retryAt: null }],
        [{ outcome: "replayed", retryAt: null, extra: 1 }],
      ]) {
        await expect(
          workerRepository(rows).port.deadLetterAutonomousSourcingCycle(
            ids.cycle,
          ),
        ).rejects.toThrow("database unavailable");
      }
    });

    it("reports a database fault as the adapter's error for every door", async () => {
      const execute = vi
        .fn<AutonomousSourcingCycleQueryExecutor>()
        .mockRejectedValue(new Error("connection lost"));
      const port = createAutonomousSourcingCycleWorkerRepository(
        execute,
        error,
      );
      await expect(
        port.claimAutonomousSourcingCycle(ids.cycle),
      ).rejects.toThrow("database unavailable");
      await expect(
        port.deadLetterAutonomousSourcingCycle(ids.cycle),
      ).rejects.toThrow("database unavailable");
      await expect(
        port.releaseAutonomousSourcingCycle({
          claimToken: ids.claimToken,
          cycleId: ids.cycle,
        }),
      ).rejects.toThrow("database unavailable");
    });
  });
});

describe("autonomous sourcing cycle runtime authority", () => {
  beforeEach(() => vi.clearAllMocks());

  const url =
    "postgresql://provena_web_login:synthetic@127.0.0.1:55922/postgres?sslmode=disable";
  const webCommand: RequestAutonomousSourcingCycleCommand = {
    ...actor,
    correlationId: ids.correlation,
    idempotencyKey: ids.key,
    roleId: ids.role,
  };
  const workerCalls = (database: ReturnType<typeof createDatabase>) => [
    () => database.claimAutonomousSourcingCycle(ids.cycle),
    () =>
      database.beginAutonomousSourcingTargetLookup({
        claimToken: ids.claimToken,
        cycleId: ids.cycle,
        skipReason: null,
        targetCompanyId: ids.target,
      }),
    () =>
      database.recordAutonomousSourcingTargetLookup({
        costMicroUsd: 0,
        costReported: false,
        domain: null,
        errorCode: null,
        lookupId: ids.lookup,
        name: null,
        outcome: "unresolved",
        providerCompanyId: null,
      }),
    () =>
      database.releaseAutonomousSourcingCycle({
        claimToken: ids.claimToken,
        cycleId: ids.cycle,
      }),
    () =>
      database.finalizeAutonomousSourcingCycle({
        claimToken: ids.claimToken,
        cycleId: ids.cycle,
        stopReason: null,
      }),
    () =>
      database.failAutonomousSourcingCycle({
        claimToken: ids.claimToken,
        cycleId: ids.cycle,
        errorCode: "provider_not_entitled",
      }),
    () => database.deadLetterAutonomousSourcingCycle(ids.cycle),
  ];

  it("keeps the web doors to the web runtime and the worker doors to the worker runtime", async () => {
    for (const runtime of [
      "worker",
      "worker-readiness",
      "web-readiness",
    ] as const) {
      const database = createDatabase(url, { runtime });
      await expect(
        database.loadAutonomousSourcingRole(actor, ids.role),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await expect(
        database.requestAutonomousSourcingCycle(webCommand),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await database.close();
    }
    for (const runtime of [
      "web",
      "web-readiness",
      "worker-readiness",
    ] as const) {
      const database = createDatabase(url, { runtime });
      for (const call of workerCalls(database)) {
        await expect(call()).rejects.toBeInstanceOf(RuntimeDatabaseError);
      }
      await database.close();
    }
    expect(prisma.query).not.toHaveBeenCalled();
  });

  it("keeps every door unavailable on a closed handle", async () => {
    const web = createDatabase(url, { runtime: "web" });
    await web.close();
    await expect(
      web.loadAutonomousSourcingRole(actor, ids.role),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.requestAutonomousSourcingCycle(webCommand),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    const worker = createDatabase(url, { runtime: "worker" });
    await worker.close();
    for (const call of workerCalls(worker)) {
      await expect(call()).rejects.toBeInstanceOf(RuntimeDatabaseError);
    }
    expect(prisma.query).not.toHaveBeenCalled();
  });
});
