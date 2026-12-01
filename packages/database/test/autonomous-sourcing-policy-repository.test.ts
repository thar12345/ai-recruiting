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
  autonomousSourcingPolicyDefaults,
  autonomousSourcingPolicySettingKeys,
  defaultMarketSignalRulesDocument,
} from "@provena/domain";

import {
  createAutonomousSourcingPolicyRepository,
  type AutonomousSourcingPolicyQueryExecutor,
} from "../src/autonomous-sourcing-policy-repository.js";
import { createDatabase, RuntimeDatabaseError } from "../src/client.ts";

const ids = {
  member: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  policy: "a5000000-0000-4000-8000-000000000001",
  user: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
};
const actor = { actorAuthUserId: ids.user, actorMemberId: ids.member };

const settingsJson = { ...autonomousSourcingPolicyDefaults };
const integerSettings = Object.fromEntries(
  Object.entries(autonomousSourcingPolicyDefaults).filter(
    ([, value]) => typeof value === "number",
  ),
);
const switchSettings = { move_read_enabled: true };
const dateSettings = { autostart_roles_created_from: null };
const seedJson = {
  changedAt: "2026-11-19T16:56:36.123456+00:00",
  origin: "migration",
  policyVersionId: ids.policy,
  reason: null,
  settings: settingsJson,
  versionNumber: 1,
};
const operatorJson = {
  ...seedJson,
  changedAt: "2026-11-24T09:30:00+00:00",
  origin: "operator",
  policyVersionId: "c0000000-0000-4000-8000-000000000002",
  reason: "Raise the cycle cap for the pilot Roles",
  settings: { ...settingsJson, cycle_cap_micro_usd: 80_000_000 },
  versionNumber: 2,
};
const loaded = (policyJson: unknown) => ({ outcome: "loaded", policyJson });
const forbidden = { outcome: "actor_forbidden", policyJson: null };

function repository(rows: unknown) {
  const execute = vi
    .fn<AutonomousSourcingPolicyQueryExecutor>()
    .mockResolvedValue(rows);
  return {
    execute,
    port: createAutonomousSourcingPolicyRepository(
      execute,
      () => new Error("database unavailable"),
    ),
  };
}

function refused(rows: unknown) {
  return expect(
    repository(rows).port.loadAutonomousSourcingPolicy(actor),
  ).rejects.toThrow("database unavailable");
}

describe("autonomous sourcing policy", () => {
  it("reads the seeded version with no reason", async () => {
    const { execute, port } = repository([loaded(seedJson)]);

    expect(await port.loadAutonomousSourcingPolicy(actor)).toEqual({
      outcome: "loaded",
      policy: {
        changedAt: new Date("2026-11-19T16:56:36.123Z"),
        marketSignalRules: defaultMarketSignalRulesDocument,
        origin: "migration",
        policyVersionId: ids.policy,
        reason: null,
        settings: integerSettings,
        switchSettings,
        dateSettings,
        versionNumber: 1,
      },
    });
    expect(execute.mock.calls[0]!.slice(1)).toEqual([ids.member, ids.user]);
  });

  it("reads an operator version with its reason and its changed value", async () => {
    const result = await repository([
      loaded(operatorJson),
    ]).port.loadAutonomousSourcingPolicy(actor);

    expect(result).toEqual({
      outcome: "loaded",
      policy: {
        changedAt: new Date("2026-11-24T09:30:00.000Z"),
        marketSignalRules: defaultMarketSignalRulesDocument,
        origin: "operator",
        policyVersionId: "c0000000-0000-4000-8000-000000000002",
        reason: "Raise the cycle cap for the pilot Roles",
        settings: { ...integerSettings, cycle_cap_micro_usd: 80_000_000 },
        switchSettings,
        dateSettings,
        versionNumber: 2,
      },
    });
  });

  it("reads a rules document an operator replaced", async () => {
    const rules = {
      ...defaultMarketSignalRulesDocument,
      fadeMonths: {
        ...defaultMarketSignalRulesDocument.fadeMonths,
        layoffs: 18,
      },
    };
    const result = await repository([
      loaded({
        ...operatorJson,
        settings: { ...operatorJson.settings, market_signal_rules_json: rules },
      }),
    ]).port.loadAutonomousSourcingPolicy(actor);

    expect(result).toMatchObject({
      policy: { marketSignalRules: rules },
    });
  });

  it("sends the actor in lowercase and refuses a malformed actor before any query", async () => {
    const { execute, port } = repository([loaded(seedJson)]);

    await port.loadAutonomousSourcingPolicy({
      actorAuthUserId: ids.user.toUpperCase(),
      actorMemberId: ids.member.toUpperCase(),
    });
    expect(execute.mock.calls[0]!.slice(1)).toEqual([ids.member, ids.user]);

    for (const bad of [
      { ...actor, actorMemberId: "not-a-uuid" },
      { ...actor, actorAuthUserId: "" },
    ]) {
      await expect(port.loadAutonomousSourcingPolicy(bad)).rejects.toThrow(
        "database unavailable",
      );
    }
    expect(execute).toHaveBeenCalledOnce();
  });

  it("answers a refused actor without a document and refuses one that carries it", async () => {
    expect(
      await repository([forbidden]).port.loadAutonomousSourcingPolicy(actor),
    ).toEqual({ outcome: "actor_forbidden" });
    await refused([{ ...forbidden, policyJson: seedJson }]);
  });

  it("refuses a result that is not exactly one row of exactly two columns", async () => {
    await refused([]);
    await refused([loaded(seedJson), loaded(seedJson)]);
    await refused([{ ...loaded(seedJson), extra: 1 }]);
    await refused([{ outcome: "loaded" }]);
    await refused([{ ...loaded(seedJson), outcome: "unknown" }]);
    await refused(null);
  });

  it("refuses a document whose keys are not exactly the version's", async () => {
    const missing = { ...seedJson } as Record<string, unknown>;
    delete missing.reason;
    await refused([loaded(missing)]);
    await refused([loaded({ ...seedJson, creator: ids.member })]);
  });

  it.each([...autonomousSourcingPolicySettingKeys])(
    "refuses a settings document without %s",
    async (key) => {
      const without = { ...settingsJson } as Record<string, unknown>;
      delete without[key];
      await refused([loaded({ ...seedJson, settings: without })]);
    },
  );

  it("refuses a settings document with a setting the catalogue does not know", async () => {
    await refused([
      loaded({
        ...seedJson,
        settings: { ...settingsJson, invented_setting: 1 },
      }),
    ]);
  });

  it("refuses a setting that is not a whole number", async () => {
    for (const bad of ["75000000", 1.5, null, -1, true, Number.NaN, 2 ** 53]) {
      await refused([
        loaded({
          ...seedJson,
          settings: { ...settingsJson, cycle_cap_micro_usd: bad },
        }),
      ]);
    }
  });

  it.each([
    ["above its maximum", { reject_sample_percent: 250 }],
    ["above its maximum", { learning_examples_max: 40 }],
    ["above its maximum", { cycle_cap_micro_usd: 1_000_000_001 }],
    ["below its minimum", { low_approval_cycle_count: 0 }],
    ["below its minimum", { cycle_cap_micro_usd: 0 }],
    [
      "above the monthly cap",
      {
        cycle_cap_micro_usd: 400_000_001,
        monthly_role_cap_micro_usd: 400_000_000,
      },
    ],
  ] as const)("refuses a setting %s: %j", async (_case, overrides) => {
    await refused([
      loaded({
        ...operatorJson,
        settings: { ...operatorJson.settings, ...overrides },
      }),
    ]);
  });

  it("accepts the limits themselves and a cycle cap equal to the monthly cap", async () => {
    const overrides = {
      cycle_cap_micro_usd: 400_000_000,
      low_approval_cycle_count: 1,
      monthly_role_cap_micro_usd: 400_000_000,
      reject_sample_percent: 100,
    };
    const result = await repository([
      loaded({
        ...operatorJson,
        settings: { ...operatorJson.settings, ...overrides },
      }),
    ]).port.loadAutonomousSourcingPolicy(actor);

    expect(result).toMatchObject({ policy: { settings: overrides } });
  });

  it("reads a switch and a date an operator changed beside the whole numbers", async () => {
    const result = await repository([
      loaded({
        ...operatorJson,
        settings: {
          ...operatorJson.settings,
          autostart_roles_created_from: "2028-02-29",
          move_read_enabled: false,
        },
      }),
    ]).port.loadAutonomousSourcingPolicy(actor);

    expect(result).toMatchObject({
      policy: {
        dateSettings: { autostart_roles_created_from: "2028-02-29" },
        settings: { ...integerSettings, cycle_cap_micro_usd: 80_000_000 },
        switchSettings: { move_read_enabled: false },
      },
    });
  });

  it("refuses a switch that is not a boolean and a date that is not a day", async () => {
    for (const overrides of [
      { move_read_enabled: 1 },
      { move_read_enabled: "true" },
      { move_read_enabled: null },
      { autostart_roles_created_from: "2026-02-30" },
      { autostart_roles_created_from: "2026-1-01" },
      { autostart_roles_created_from: 20261201 },
      { autostart_roles_created_from: true },
    ]) {
      await refused([
        loaded({
          ...operatorJson,
          settings: { ...operatorJson.settings, ...overrides },
        }),
      ]);
    }
  });

  it("refuses a rules document the engine's own reader refuses", async () => {
    const withoutWeights = { ...defaultMarketSignalRulesDocument } as Record<
      string,
      unknown
    >;
    delete withoutWeights.weights;
    for (const bad of [
      null,
      "rules",
      {},
      withoutWeights,
      { ...defaultMarketSignalRulesDocument, unexpected: 1 },
      {
        ...defaultMarketSignalRulesDocument,
        fadeMonths: {
          ...defaultMarketSignalRulesDocument.fadeMonths,
          layoffs: 0,
        },
      },
    ]) {
      await refused([
        loaded({
          ...seedJson,
          settings: { ...settingsJson, market_signal_rules_json: bad },
        }),
      ]);
    }
  });

  it("refuses an identity, version, origin or time it cannot read", async () => {
    await refused([loaded({ ...seedJson, policyVersionId: "not-a-uuid" })]);
    await refused([loaded({ ...seedJson, versionNumber: 0 })]);
    await refused([loaded({ ...seedJson, versionNumber: 1.5 })]);
    await refused([loaded({ ...seedJson, origin: "web" })]);
    await refused([loaded({ ...seedJson, changedAt: "yesterday" })]);
    await refused([loaded({ ...seedJson, changedAt: null })]);
  });

  it("holds the reason to the version's origin and to the table's limits", async () => {
    await refused([loaded({ ...seedJson, reason: "A seeded version" })]);
    for (const reason of [
      null,
      "",
      " padded",
      "padded ",
      "padded\n ",
      42,
      "x".repeat(1001),
    ]) {
      await refused([loaded({ ...operatorJson, reason })]);
    }
  });

  it("strips only spaces, as the table does: a newline, tab or no-break space at either end is valid", async () => {
    for (const reason of [
      "Raise the cap\n",
      "\tRaise the cap",
      "Raise the cap\u00a0",
      "\nRaise the cap\r\n",
    ]) {
      const result = await repository([
        loaded({ ...operatorJson, reason }),
      ]).port.loadAutonomousSourcingPolicy(actor);

      expect(result).toMatchObject({ policy: { reason } });
    }
  });

  it("counts a reason in code points, as the table counts characters", async () => {
    const atLimit = "\u{1F600}".repeat(1000);
    const result = await repository([
      loaded({ ...operatorJson, reason: atLimit }),
    ]).port.loadAutonomousSourcingPolicy(actor);

    expect(result).toMatchObject({ policy: { reason: atLimit } });
    expect([...atLimit].length).toBe(1000);
    expect(atLimit.length).toBe(2000);
    await refused([loaded({ ...operatorJson, reason: `${atLimit}\u{1F600}` })]);
  });

  it("turns a failed query into the runtime error and leaks nothing", async () => {
    const execute = vi
      .fn<AutonomousSourcingPolicyQueryExecutor>()
      .mockRejectedValue(new Error("password=secret"));
    const port = createAutonomousSourcingPolicyRepository(
      execute,
      () => new Error("database unavailable"),
    );

    await expect(port.loadAutonomousSourcingPolicy(actor)).rejects.toThrow(
      "database unavailable",
    );
  });
});

describe("autonomous sourcing policy runtime guard", () => {
  beforeEach(() => {
    prisma.disconnect.mockClear();
    prisma.query.mockReset();
  });

  it("serves the web runtime only and not a closed database", async () => {
    prisma.query.mockResolvedValue([loaded(seedJson)]);
    const web = createDatabase("postgresql://web.invalid/db", {
      runtime: "web",
    });
    await expect(
      web.loadAutonomousSourcingPolicy(actor),
    ).resolves.toMatchObject({ outcome: "loaded" });
    await web.close();
    await expect(
      web.loadAutonomousSourcingPolicy(actor),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);

    const worker = createDatabase("postgresql://worker.invalid/db", {
      runtime: "worker",
    });
    await expect(
      worker.loadAutonomousSourcingPolicy(actor),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await worker.close();
  });
});
