import { beforeEach, describe, expect, it, vi } from "vitest";

const prisma = vi.hoisted(() => ({
  disconnect: vi.fn(async () => undefined),
  query: vi.fn(),
}));
vi.mock("@prisma/adapter-pg", () => ({ PrismaPg: class {} }));
vi.mock("../../src/generated/prisma/client.ts", () => ({
  Prisma: { TransactionIsolationLevel: { ReadCommitted: "ReadCommitted" } },
  PrismaClient: class {
    readonly $queryRaw = prisma.query;
    readonly $disconnect = prisma.disconnect;
  },
}));

import {
  talentIntelligencePolicyDefaults,
  talentIntelligencePolicySettingKeys,
} from "@provena/domain";

import { createDatabase, RuntimeDatabaseError } from "../../src/client.ts";
import {
  createTalentIntelligencePolicyRepository,
  type TalentIntelligencePolicyQueryExecutor,
} from "../../src/talent-intelligence/index.ts";

const ids = {
  change: "c0000000-0000-4000-8000-000000000002",
  correlation: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  member: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  policy: "7a1e0000-0000-4000-8000-000000000001",
  user: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
};
const actor = { actorAuthUserId: ids.user, actorMemberId: ids.member };

const settingsJson = { ...talentIntelligencePolicyDefaults };
const seedJson = {
  changedAt: "2026-11-29T04:51:38.123456+00:00",
  origin: "migration",
  policyVersionId: ids.policy,
  reason: null,
  settings: settingsJson,
  versionNumber: 1,
};
const memberJson = {
  ...seedJson,
  changedAt: "2026-11-30T09:30:00+00:00",
  origin: "member",
  policyVersionId: ids.change,
  reason: "Tighten the daily cap while the module is new",
  settings: { ...settingsJson, daily_cap_micro_usd: 25_000_000 },
  versionNumber: 2,
};
const loaded = (policyJson: unknown) => ({ outcome: "loaded", policyJson });
const forbidden = { outcome: "actor_forbidden", policyJson: null };

const command = {
  changes: { daily_cap_micro_usd: 25_000_000 },
  correlationId: ids.correlation,
  expectedVersion: 1,
  reason: "Tighten the daily cap while the module is new",
};
const saved = (overrides: Record<string, unknown>) => ({
  changedKeys: null,
  outcome: "changed",
  policyVersionId: ids.change,
  problems: null,
  versionNumber: 2,
  ...overrides,
});

function repository(rows: unknown) {
  const execute = vi
    .fn<TalentIntelligencePolicyQueryExecutor>()
    .mockResolvedValue(rows);
  return {
    execute,
    port: createTalentIntelligencePolicyRepository(
      execute,
      () => new Error("database unavailable"),
    ),
  };
}

function refusedLoad(rows: unknown) {
  return expect(
    repository(rows).port.loadTalentIntelligencePolicy(actor),
  ).rejects.toThrow("database unavailable");
}

function refusedSave(rows: unknown) {
  return expect(
    repository(rows).port.saveTalentIntelligencePolicy(actor, command),
  ).rejects.toThrow("database unavailable");
}

describe("talent intelligence policy read", () => {
  it("reads the seeded version with no reason", async () => {
    const { execute, port } = repository([loaded(seedJson)]);

    expect(await port.loadTalentIntelligencePolicy(actor)).toEqual({
      outcome: "loaded",
      policy: {
        changedAt: new Date("2026-11-29T04:51:38.123Z"),
        origin: "migration",
        policyVersionId: ids.policy,
        reason: null,
        settings: talentIntelligencePolicyDefaults,
        versionNumber: 1,
      },
    });
    expect(execute.mock.calls[0]![0].join("?")).toContain(
      "private.load_talent_intelligence_policy(",
    );
    expect(execute.mock.calls[0]![0].join("?")).toContain("::pg_catalog.uuid");
    expect(execute.mock.calls[0]!.slice(1)).toEqual([ids.member, ids.user]);
  });

  it("reads a Member's version with its reason and its changed value", async () => {
    expect(
      await repository([loaded(memberJson)]).port.loadTalentIntelligencePolicy(
        actor,
      ),
    ).toEqual({
      outcome: "loaded",
      policy: {
        changedAt: new Date("2026-11-30T09:30:00.000Z"),
        origin: "member",
        policyVersionId: ids.change,
        reason: "Tighten the daily cap while the module is new",
        settings: {
          ...talentIntelligencePolicyDefaults,
          daily_cap_micro_usd: 25_000_000,
        },
        versionNumber: 2,
      },
    });
  });

  it("sends the actor in lowercase and refuses a malformed actor before any query", async () => {
    const { execute, port } = repository([loaded(seedJson)]);

    await port.loadTalentIntelligencePolicy({
      actorAuthUserId: ids.user.toUpperCase(),
      actorMemberId: ids.member.toUpperCase(),
    });
    expect(execute.mock.calls[0]!.slice(1)).toEqual([ids.member, ids.user]);

    for (const bad of [
      { ...actor, actorMemberId: "not-a-uuid" },
      { ...actor, actorAuthUserId: "" },
    ]) {
      await expect(port.loadTalentIntelligencePolicy(bad)).rejects.toThrow(
        "database unavailable",
      );
    }
    expect(execute).toHaveBeenCalledOnce();
  });

  it("answers a refused actor without a document and refuses one that carries it", async () => {
    expect(
      await repository([forbidden]).port.loadTalentIntelligencePolicy(actor),
    ).toEqual({ outcome: "actor_forbidden" });
    await refusedLoad([{ ...forbidden, policyJson: seedJson }]);
  });

  it("refuses a result that is not exactly one row of exactly two columns", async () => {
    await refusedLoad([]);
    await refusedLoad([loaded(seedJson), loaded(seedJson)]);
    await refusedLoad([{ ...loaded(seedJson), extra: 1 }]);
    await refusedLoad([{ outcome: "loaded" }]);
    await refusedLoad([{ ...loaded(seedJson), outcome: "unknown" }]);
    await refusedLoad(null);
  });

  it("refuses a document whose keys are not exactly the version's", async () => {
    const missing = { ...seedJson } as Record<string, unknown>;
    delete missing.reason;
    await refusedLoad([loaded(missing)]);
    await refusedLoad([loaded({ ...seedJson, creator: ids.member })]);
  });

  it.each([...talentIntelligencePolicySettingKeys])(
    "refuses a settings document without %s",
    async (key) => {
      const without = { ...settingsJson } as Record<string, unknown>;
      delete without[key];
      await refusedLoad([loaded({ ...seedJson, settings: without })]);
    },
  );

  it("refuses a settings document with a setting the catalogue does not know", async () => {
    await refusedLoad([
      loaded({
        ...seedJson,
        settings: { ...settingsJson, invented_setting: 1 },
      }),
    ]);
  });

  it("refuses a setting that is not a whole number", async () => {
    for (const bad of ["50000000", 1.5, null, -1, true, Number.NaN, 2 ** 53]) {
      await refusedLoad([
        loaded({
          ...seedJson,
          settings: { ...settingsJson, daily_cap_micro_usd: bad },
        }),
      ]);
    }
  });

  it.each([
    ["above its maximum", { daily_cap_micro_usd: 500_000_001 }],
    ["above its maximum", { reservation_timeout_minutes: 1441 }],
    ["below its minimum", { daily_cap_micro_usd: 999_999 }],
    ["below its minimum", { reservation_timeout_minutes: 4 }],
  ] as const)("refuses a setting %s: %j", async (_case, overrides) => {
    await refusedLoad([
      loaded({
        ...memberJson,
        settings: { ...memberJson.settings, ...overrides },
      }),
    ]);
  });

  it("accepts the limits themselves", async () => {
    const overrides = {
      daily_cap_micro_usd: 500_000_000,
      reservation_timeout_minutes: 5,
    };
    const result = await repository([
      loaded({
        ...memberJson,
        settings: { ...memberJson.settings, ...overrides },
      }),
    ]).port.loadTalentIntelligencePolicy(actor);

    expect(result).toMatchObject({ policy: { settings: overrides } });
  });

  it("refuses an identity, version, origin or time it cannot read", async () => {
    await refusedLoad([loaded({ ...seedJson, policyVersionId: "not-a-uuid" })]);
    await refusedLoad([loaded({ ...seedJson, versionNumber: 0 })]);
    await refusedLoad([loaded({ ...seedJson, versionNumber: 1.5 })]);
    await refusedLoad([loaded({ ...seedJson, origin: "operator" })]);
    await refusedLoad([loaded({ ...seedJson, changedAt: "yesterday" })]);
    await refusedLoad([loaded({ ...seedJson, changedAt: null })]);
  });

  it("holds the reason to the version's origin and to the table's limits", async () => {
    await refusedLoad([loaded({ ...seedJson, reason: "A seeded version" })]);
    for (const reason of [
      null,
      "",
      " padded",
      "padded ",
      "padded\n ",
      42,
      "x".repeat(1001),
    ]) {
      await refusedLoad([loaded({ ...memberJson, reason })]);
    }
  });

  it("strips only spaces, as the table does: a newline, tab or no-break space at either end is valid", async () => {
    for (const reason of [
      "Raise the cap\n",
      "\tRaise the cap",
      "Raise the cap ",
      "\nRaise the cap\r\n",
    ]) {
      const result = await repository([
        loaded({ ...memberJson, reason }),
      ]).port.loadTalentIntelligencePolicy(actor);

      expect(result).toMatchObject({ policy: { reason } });
    }
  });

  it("counts a reason in code points, as the table counts characters", async () => {
    const atLimit = "\u{1F600}".repeat(1000);
    const result = await repository([
      loaded({ ...memberJson, reason: atLimit }),
    ]).port.loadTalentIntelligencePolicy(actor);

    expect(result).toMatchObject({ policy: { reason: atLimit } });
    expect([...atLimit].length).toBe(1000);
    expect(atLimit.length).toBe(2000);
    await refusedLoad([
      loaded({ ...memberJson, reason: `${atLimit}\u{1F600}` }),
    ]);
  });

  it("turns a failed query into the runtime error and leaks nothing", async () => {
    const execute = vi
      .fn<TalentIntelligencePolicyQueryExecutor>()
      .mockRejectedValue(new Error("password=secret"));
    const port = createTalentIntelligencePolicyRepository(
      execute,
      () => new Error("database unavailable"),
    );

    await expect(port.loadTalentIntelligencePolicy(actor)).rejects.toThrow(
      "database unavailable",
    );
    await expect(
      port.saveTalentIntelligencePolicy(actor, command),
    ).rejects.toThrow("database unavailable");
  });
});

describe("talent intelligence policy save", () => {
  it("sends the actor, the version, the changes as one document, the reason and the correlation id", async () => {
    const { execute, port } = repository([
      saved({ changedKeys: ["daily_cap_micro_usd"] }),
    ]);

    await port.saveTalentIntelligencePolicy(
      {
        actorAuthUserId: ids.user.toUpperCase(),
        actorMemberId: ids.member.toUpperCase(),
      },
      { ...command, correlationId: ids.correlation.toUpperCase() },
    );

    const text = execute.mock.calls[0]![0].join("?");
    expect(text).toContain("private.save_talent_intelligence_policy(");
    expect(text).toContain("::pg_catalog.int4");
    expect(text).toContain("::pg_catalog.jsonb");
    expect(text).toContain("::pg_catalog.text");
    expect(execute.mock.calls[0]!.slice(1)).toEqual([
      ids.member,
      ids.user,
      1,
      '{"daily_cap_micro_usd":25000000}',
      command.reason,
      ids.correlation,
    ]);
  });

  it("maps a change to the new version and the keys it changed", async () => {
    expect(
      await repository([
        saved({
          changedKeys: ["daily_cap_micro_usd", "reservation_timeout_minutes"],
        }),
      ]).port.saveTalentIntelligencePolicy(actor, command),
    ).toEqual({
      changedKeys: ["daily_cap_micro_usd", "reservation_timeout_minutes"],
      outcome: "changed",
      policyVersionId: ids.change,
      versionNumber: 2,
    });
  });

  it("maps unchanged and a version conflict to the version in force", async () => {
    expect(
      await repository([
        saved({ changedKeys: [], outcome: "unchanged", versionNumber: 3 }),
      ]).port.saveTalentIntelligencePolicy(actor, command),
    ).toEqual({
      outcome: "unchanged",
      policyVersionId: ids.change,
      versionNumber: 3,
    });
    expect(
      await repository([
        saved({ outcome: "version_conflict", versionNumber: 3 }),
      ]).port.saveTalentIntelligencePolicy(actor, command),
    ).toEqual({
      outcome: "version_conflict",
      policyVersionId: ids.change,
      versionNumber: 3,
    });
  });

  it("maps an invalid request to its problems, setting problems and request problems alike", async () => {
    const problems = [
      {
        code: "reason_invalid",
        maximum: null,
        minimum: null,
        setting: "reason",
      },
      {
        code: "below_minimum",
        maximum: 500_000_000,
        minimum: 1_000_000,
        setting: "daily_cap_micro_usd",
      },
      {
        code: "unknown_setting",
        maximum: null,
        minimum: null,
        setting: "nothing",
      },
    ];
    expect(
      await repository([
        saved({
          changedKeys: null,
          outcome: "invalid_request",
          policyVersionId: null,
          problems,
          versionNumber: null,
        }),
      ]).port.saveTalentIntelligencePolicy(actor, command),
    ).toEqual({ outcome: "invalid_request", problems });
  });

  it("maps a refused actor to a bare answer", async () => {
    expect(
      await repository([
        saved({
          outcome: "actor_forbidden",
          policyVersionId: null,
          versionNumber: null,
        }),
      ]).port.saveTalentIntelligencePolicy(actor, command),
    ).toEqual({ outcome: "actor_forbidden" });
  });

  it("refuses an input it cannot send, before any query", async () => {
    const { execute, port } = repository([saved({})]);
    for (const [badActor, badCommand] of [
      [{ ...actor, actorMemberId: "not-a-uuid" }, command],
      [{ ...actor, actorAuthUserId: "" }, command],
      [actor, { ...command, correlationId: "not-a-uuid" }],
      [actor, { ...command, expectedVersion: 1.5 }],
      [actor, { ...command, expectedVersion: 2 ** 31 }],
      [actor, { ...command, reason: 7 }],
      [actor, { ...command, changes: null }],
      [actor, { ...command, changes: [1] }],
    ] as const) {
      await expect(
        port.saveTalentIntelligencePolicy(
          badActor,
          badCommand as unknown as typeof command,
        ),
      ).rejects.toThrow("database unavailable");
    }
    expect(execute).not.toHaveBeenCalled();
  });

  it("passes a malformed value to the database to name, instead of judging it", async () => {
    const { execute, port } = repository([
      saved({
        outcome: "invalid_request",
        policyVersionId: null,
        problems: [
          {
            code: "not_an_integer",
            maximum: 500_000_000,
            minimum: 1_000_000,
            setting: "daily_cap_micro_usd",
          },
        ],
        versionNumber: null,
      }),
    ]);

    await port.saveTalentIntelligencePolicy(actor, {
      ...command,
      changes: { daily_cap_micro_usd: 5.5 },
    });
    expect(execute.mock.calls[0]![4]).toBe('{"daily_cap_micro_usd":5.5}');
  });

  it("refuses a result that is not exactly one row of exactly five columns", async () => {
    await refusedSave([]);
    await refusedSave([
      saved({ changedKeys: ["daily_cap_micro_usd"] }),
      saved({}),
    ]);
    await refusedSave([
      { ...saved({ changedKeys: ["daily_cap_micro_usd"] }), extra: 1 },
    ]);
    await refusedSave([{ outcome: "changed" }]);
    await refusedSave([saved({ outcome: "unknown" })]);
    await refusedSave(null);
  });

  it.each([
    ["changed with no keys", { changedKeys: [] }],
    ["changed with unknown keys", { changedKeys: ["invented_setting"] }],
    [
      "changed with a key twice",
      { changedKeys: ["daily_cap_micro_usd", "daily_cap_micro_usd"] },
    ],
    [
      "changed with problems",
      { changedKeys: ["daily_cap_micro_usd"], problems: [] },
    ],
    [
      "changed at version 1",
      { changedKeys: ["daily_cap_micro_usd"], versionNumber: 1 },
    ],
    [
      "changed without an id",
      { changedKeys: ["daily_cap_micro_usd"], policyVersionId: null },
    ],
    [
      "changed with a malformed id",
      { changedKeys: ["daily_cap_micro_usd"], policyVersionId: "not-a-uuid" },
    ],
    [
      "unchanged with keys",
      { changedKeys: ["daily_cap_micro_usd"], outcome: "unchanged" },
    ],
    ["unchanged with no key list", { changedKeys: null, outcome: "unchanged" }],
    ["a conflict with keys", { changedKeys: [], outcome: "version_conflict" }],
    ["a conflict with problems", { outcome: "version_conflict", problems: [] }],
    [
      "an actor refusal with a version",
      { outcome: "actor_forbidden", policyVersionId: null },
    ],
    [
      "an invalid request with no problems",
      {
        outcome: "invalid_request",
        policyVersionId: null,
        problems: [],
        versionNumber: null,
      },
    ],
    [
      "an invalid request with a version",
      {
        outcome: "invalid_request",
        problems: [
          {
            code: "reason_invalid",
            maximum: null,
            minimum: null,
            setting: "reason",
          },
        ],
      },
    ],
    [
      "an invalid request with a code nobody names",
      {
        outcome: "invalid_request",
        policyVersionId: null,
        problems: [
          { code: "weird", maximum: null, minimum: null, setting: "reason" },
        ],
        versionNumber: null,
      },
    ],
    [
      "an invalid request with a problem that has an extra key",
      {
        outcome: "invalid_request",
        policyVersionId: null,
        problems: [
          {
            code: "reason_invalid",
            extra: 1,
            maximum: null,
            minimum: null,
            setting: "reason",
          },
        ],
        versionNumber: null,
      },
    ],
  ] as const)("refuses %s", async (_name, overrides) => {
    await refusedSave([saved(overrides)]);
  });
});

describe("talent intelligence policy runtime guard", () => {
  beforeEach(() => {
    prisma.disconnect.mockClear();
    prisma.query.mockReset();
  });

  it("serves the web runtime only and not a closed database", async () => {
    prisma.query.mockResolvedValueOnce([loaded(seedJson)]);
    prisma.query.mockResolvedValueOnce([
      saved({ changedKeys: ["daily_cap_micro_usd"] }),
    ]);
    const web = createDatabase("postgresql://web.invalid/db", {
      runtime: "web",
    });
    await expect(
      web.loadTalentIntelligencePolicy(actor),
    ).resolves.toMatchObject({ outcome: "loaded" });
    await expect(
      web.saveTalentIntelligencePolicy(actor, command),
    ).resolves.toMatchObject({ outcome: "changed" });
    await web.close();
    await expect(
      web.loadTalentIntelligencePolicy(actor),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.saveTalentIntelligencePolicy(actor, command),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);

    const worker = createDatabase("postgresql://worker.invalid/db", {
      runtime: "worker",
    });
    await expect(
      worker.loadTalentIntelligencePolicy(actor),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      worker.saveTalentIntelligencePolicy(actor, command),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await worker.close();
  });
});
