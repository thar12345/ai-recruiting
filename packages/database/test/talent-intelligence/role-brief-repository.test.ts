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

import type { SetTalentRoleFunctionCommand } from "@provena/application";
import { decideTalentRoleBrief, talentFunctionKeys } from "@provena/domain";

import { createDatabase, RuntimeDatabaseError } from "../../src/client.ts";
import {
  createTalentRoleBriefRepository,
  type TalentRoleBriefQueryExecutor,
} from "../../src/talent-intelligence/index.ts";

const ids = {
  company: "22222222-2222-4222-8222-222222222222",
  correlation: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  member: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  role: "33333333-3333-4333-8333-333333333333",
  user: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  version: "11111111-1111-4111-8111-111111111111",
};
const actor = { actorAuthUserId: ids.user, actorMemberId: ids.member };

const band = {
  levelMax: "lead",
  levelMin: "senior",
  yearsMax: 12,
  yearsMin: 5,
};
const approvedJson = {
  approvedAt: "2026-11-01T10:00:00+00:00",
  locationRules: [{ key: "location_rule:0", text: "Remote in Europe" }],
  mustHaves: [
    { key: "must_have:0", text: "Five years of Go" },
    { key: "must_have:1", text: "Has led a team" },
  ],
  seniorityBand: band,
  targetCompanies: [{ key: "target_company:0", text: "Acme Robotics" }],
  versionId: ids.version,
  versionNumber: 3,
};
const stageJson = {
  fundingTotalUsd: 40_000_000,
  growthBasisPoints: 18_000,
  headcount: 120,
  latestRound: "series_b",
  latestRoundOn: "2026-03-01",
  source: "provider",
};
const readyJson = {
  approved: approvedJson,
  clientStage: stageJson,
  companyDomain: "client.example",
  companyId: ids.company,
  companyName: "Client Co",
  functionCorrection: null,
  correctionLockVersion: 0,
  roleId: ids.role,
  roleTitle: "Staff Engineer",
};
const loaded = (inputsJson: unknown) => ({ inputsJson, outcome: "loaded" });
const notFound = { inputsJson: null, outcome: "role_not_found" };
const forbidden = { inputsJson: null, outcome: "actor_forbidden" };

function repository(rows: unknown) {
  const execute = vi.fn<TalentRoleBriefQueryExecutor>().mockResolvedValue(rows);
  return {
    execute,
    port: createTalentRoleBriefRepository(
      execute,
      () => new Error("database unavailable"),
    ),
  };
}

function readOne(json: unknown) {
  return repository([loaded(json)]).port.readTalentRoleBriefInputs(ids.role);
}

function refusedRead(json: unknown) {
  return expect(readOne(json)).rejects.toThrow("database unavailable");
}

function refusedMemberRead(rows: unknown) {
  return expect(
    repository(rows).port.readTalentRoleBriefInputsForMember(actor, ids.role),
  ).rejects.toThrow("database unavailable");
}

const without = (document: Record<string, unknown>, key: string) => {
  const copy = { ...document };
  delete copy[key];
  return copy;
};

describe("talent role brief worker read", () => {
  it("reads a ready Role", async () => {
    const { execute, port } = repository([loaded(readyJson)]);
    const result = await port.readTalentRoleBriefInputs(ids.role);

    expect(result).toEqual({
      inputs: {
        approved: {
          locationRules: [{ key: "location_rule:0", text: "Remote in Europe" }],
          mustHaves: [
            { key: "must_have:0", text: "Five years of Go" },
            { key: "must_have:1", text: "Has led a team" },
          ],
          seniorityBand: band,
          source: {
            approvedAt: new Date("2026-11-01T10:00:00.000Z"),
            kind: "role_brain",
            versionId: ids.version,
            versionNumber: 3,
          },
          targetCompanies: [{ key: "target_company:0", text: "Acme Robotics" }],
        },
        clientStage: stageJson,
        companyDomain: "client.example",
        companyId: ids.company,
        companyName: "Client Co",
        functionCorrection: null,
        roleId: ids.role,
        roleTitle: "Staff Engineer",
      },
      outcome: "found",
    });
    expect(execute.mock.calls[0]![0].join("?")).toContain(
      "private.load_talent_role_brief_inputs(",
    );
    expect(execute.mock.calls[0]![0].join("?")).toContain("::pg_catalog.uuid");
    expect(execute.mock.calls[0]!.slice(1)).toEqual([ids.role]);
  });

  it("gives a brief that is ready, from a ready Role", async () => {
    const result = await readOne(readyJson);
    if (result.outcome !== "found") throw new Error("expected found");
    expect(decideTalentRoleBrief(result.inputs).outcome).toBe("ready");
  });

  it("reads a Role with no approved Role Brain, so the brief is not ready", async () => {
    const result = await readOne({ ...readyJson, approved: null });
    if (result.outcome !== "found") throw new Error("expected found");
    expect(result.inputs.approved).toBeNull();
    expect(decideTalentRoleBrief(result.inputs)).toEqual({
      missing: ["approved_role_brain", "seniority_band"],
      outcome: "not_ready",
    });
  });

  it("reads an approved version with no band", async () => {
    const result = await readOne({
      ...readyJson,
      approved: { ...approvedJson, seniorityBand: null },
    });
    if (result.outcome !== "found") throw new Error("expected found");
    expect(decideTalentRoleBrief(result.inputs)).toEqual({
      missing: ["seniority_band"],
      outcome: "not_ready",
    });
  });

  it("reads a title no rule matches", async () => {
    const result = await readOne({ ...readyJson, roleTitle: "Manager" });
    if (result.outcome !== "found") throw new Error("expected found");
    expect(decideTalentRoleBrief(result.inputs)).toEqual({
      missing: ["function"],
      outcome: "not_ready",
    });
  });

  it("reads a Member's correction", async () => {
    const result = await readOne({
      ...readyJson,
      functionCorrection: "product",
      correctionLockVersion: 3,
    });
    if (result.outcome !== "found") throw new Error("expected found");
    expect(result.inputs.functionCorrection).toBe("product");
    const decision = decideTalentRoleBrief(result.inputs);
    expect(decision.outcome === "ready" && decision.content.function).toEqual({
      key: "product",
      source: "member",
    });
  });

  it("reads a Role with no client stage and a stage with only a round", async () => {
    const none = await readOne({ ...readyJson, clientStage: null });
    expect(none).toMatchObject({ inputs: { clientStage: null } });
    const roundOnly = await readOne({
      ...readyJson,
      clientStage: {
        ...stageJson,
        fundingTotalUsd: null,
        growthBasisPoints: null,
        headcount: null,
        latestRoundOn: null,
      },
    });
    expect(roundOnly).toMatchObject({
      inputs: { clientStage: { latestRound: "series_b", headcount: null } },
    });
  });

  it("reads empty and full item lists", async () => {
    const empty = await readOne({
      ...readyJson,
      approved: {
        ...approvedJson,
        locationRules: [],
        mustHaves: [],
        targetCompanies: [],
      },
    });
    expect(empty).toMatchObject({
      inputs: { approved: { mustHaves: [], targetCompanies: [] } },
    });
    // A weekly diff can leave more items in a section than a first generation holds.
    const many = Array.from({ length: 120 }, (_, index) => ({
      key: `must_have:${index}`,
      text: `Item ${index}`,
    }));
    const full = await readOne({
      ...readyJson,
      approved: { ...approvedJson, mustHaves: many },
    });
    expect(full).toMatchObject({
      inputs: { approved: { mustHaves: { length: 120 } } },
    });
  });

  it("answers role_not_found without a document", async () => {
    expect(
      await repository([notFound]).port.readTalentRoleBriefInputs(ids.role),
    ).toEqual({ outcome: "role_not_found" });
    await expect(
      repository([
        { ...notFound, inputsJson: readyJson },
      ]).port.readTalentRoleBriefInputs(ids.role),
    ).rejects.toThrow("database unavailable");
  });

  it("sends the Role in lowercase and refuses a malformed Role before any query", async () => {
    const { execute, port } = repository([loaded(readyJson)]);
    await port.readTalentRoleBriefInputs(ids.role.toUpperCase());
    expect(execute.mock.calls[0]!.slice(1)).toEqual([ids.role]);
    await expect(port.readTalentRoleBriefInputs("not-a-uuid")).rejects.toThrow(
      "database unavailable",
    );
    expect(execute).toHaveBeenCalledOnce();
  });

  it("refuses a result that is not exactly one row of exactly two columns", async () => {
    const refused = (rows: unknown) =>
      expect(
        repository(rows).port.readTalentRoleBriefInputs(ids.role),
      ).rejects.toThrow("database unavailable");
    await refused([]);
    await refused([loaded(readyJson), loaded(readyJson)]);
    await refused([{ ...loaded(readyJson), extra: 1 }]);
    await refused([{ outcome: "loaded" }]);
    await refused([{ ...loaded(readyJson), outcome: "unknown" }]);
    await refused([{ ...loaded(readyJson), outcome: "actor_forbidden" }]);
    await refused(null);
  });

  it("refuses a document with an extra key, a missing key or a Member id", async () => {
    await refusedRead({ ...readyJson, memberId: ids.member });
    await refusedRead({ ...readyJson, assignedByMemberId: ids.member });
    await refusedRead(without(readyJson, "clientStage"));
    await refusedRead(without(readyJson, "companyDomain"));
    await refusedRead({
      ...readyJson,
      functionCorrection: { functionKey: "product", lockVersion: 3 },
    });
    await refusedRead({
      ...readyJson,
      functionCorrection: "product",
      correctionLockVersion: 3,
      correctionMemberId: ids.member,
    });
    await refusedRead({
      ...readyJson,
      approved: { ...approvedJson, approvedBy: ids.member },
    });
    await refusedRead({
      ...readyJson,
      approved: without(approvedJson, "seniorityBand"),
    });
    await refusedRead({
      ...readyJson,
      clientStage: { ...stageJson, setBy: ids.member },
    });
    await refusedRead({ ...readyJson, approved: [] });
    await refusedRead([]);
    await refusedRead(null);
  });

  it("refuses a document for another Role or with an empty name or title", async () => {
    await refusedRead({ ...readyJson, roleId: ids.company });
    await refusedRead({ ...readyJson, roleTitle: "" });
    await refusedRead({ ...readyJson, companyName: "" });
    await refusedRead({ ...readyJson, companyId: "not-a-uuid" });
    await refusedRead({ ...readyJson, companyDomain: 3 });
  });

  it("refuses a malformed item", async () => {
    for (const item of [
      { key: "", text: "x" },
      { key: "k", text: "" },
      { key: "k", text: "   " },
      { key: "k", text: "x".repeat(5001) },
      { key: "k", text: "x", extra: 1 },
      { key: "k" },
      { key: 1, text: "x" },
      { key: "k", text: null },
      "text",
    ]) {
      await refusedRead({
        ...readyJson,
        approved: { ...approvedJson, targetCompanies: [item] },
      });
    }
    await refusedRead({
      ...readyJson,
      approved: { ...approvedJson, locationRules: null },
    });
  });

  it("counts an item's characters as code points", async () => {
    const atLimit = "\u{1F600}".repeat(5000);
    const result = await readOne({
      ...readyJson,
      approved: {
        ...approvedJson,
        mustHaves: [{ key: "k", text: atLimit }],
      },
    });
    expect(result).toMatchObject({ outcome: "found" });
    expect(atLimit.length).toBe(10_000);
    await refusedRead({
      ...readyJson,
      approved: {
        ...approvedJson,
        mustHaves: [{ key: "k", text: `${atLimit}\u{1F600}` }],
      },
    });
  });

  it.each([
    ["a missing level", { levelMax: "lead", yearsMax: 12, yearsMin: 5 }],
    ["a level off the ladder", { ...band, levelMin: "staff" }],
    ["a backwards level range", { ...band, levelMin: "lead", levelMax: "mid" }],
    ["years above 50", { ...band, yearsMax: 51 }],
    ["backwards years", { ...band, yearsMin: 13 }],
    ["an extra band key", { ...band, extra: 1 }],
    ["a band that is not an object", "senior"],
  ])("refuses %s", async (_name, seniorityBand) => {
    await refusedRead({
      ...readyJson,
      approved: { ...approvedJson, seniorityBand },
    });
  });

  it.each([
    ["an unknown function key", "data", 1],
    ["a function key in the wrong case", "Sales", 1],
    ["a function key that is not text", 3, 1],
    ["a function with version 0", "sales", 0],
    ["a negative version", null, -1],
    ["a fractional version", "sales", 1.5],
    ["a text version", "sales", "1"],
  ])(
    "refuses a correction with %s",
    async (_name, functionCorrection, correctionLockVersion) => {
      await refusedRead({
        ...readyJson,
        correctionLockVersion,
        functionCorrection,
      });
    },
  );

  it("reads a cleared correction as no function with the version it reached", async () => {
    const result = await readOne({
      ...readyJson,
      correctionLockVersion: 4,
      functionCorrection: null,
    });
    expect(result).toMatchObject({
      inputs: { functionCorrection: null },
      outcome: "found",
    });
  });

  it.each([
    ["a bad approval time", { approvedAt: "yesterday" }],
    ["an approval time that is not text", { approvedAt: 1_700_000_000 }],
    ["a version number of 0", { versionNumber: 0 }],
    ["a text version number", { versionNumber: "3" }],
    ["a version id that is not a uuid", { versionId: "version-1" }],
  ])("refuses an approved version with %s", async (_name, overrides) => {
    await refusedRead({
      ...readyJson,
      approved: { ...approvedJson, ...overrides },
    });
  });

  it.each([
    ["a negative headcount", { headcount: -1 }],
    ["a fractional headcount", { headcount: 1.5 }],
    ["a headcount above the column", { headcount: 10_000_001 }],
    ["growth below the column", { growthBasisPoints: -10_001 }],
    ["growth above the column", { growthBasisPoints: 100_000_001 }],
    ["a round with capitals", { latestRound: "Series_B" }],
    ["a round with a space", { latestRound: "series b" }],
    ["an empty round", { latestRound: "" }],
    ["a round of 81 characters", { latestRound: `a${"b".repeat(80)}` }],
    ["a date in the wrong shape", { latestRoundOn: "03/01/2026" }],
    ["a date that does not exist", { latestRoundOn: "2026-02-30" }],
    ["a negative funding total", { fundingTotalUsd: -1 }],
    ["a funding total beyond a safe integer", { fundingTotalUsd: 2 ** 53 }],
    ["an unknown source", { source: "exa" }],
    ["a null source", { source: null }],
  ])("refuses a stage with %s", async (_name, overrides) => {
    await refusedRead({
      ...readyJson,
      clientStage: { ...stageJson, ...overrides },
    });
  });

  it("refuses a stage in which nothing is known", async () => {
    await refusedRead({
      ...readyJson,
      clientStage: {
        ...stageJson,
        fundingTotalUsd: null,
        headcount: null,
        latestRound: null,
      },
    });
  });

  it("accepts stage figures at the column limits", async () => {
    const result = await readOne({
      ...readyJson,
      clientStage: {
        ...stageJson,
        fundingTotalUsd: Number.MAX_SAFE_INTEGER,
        growthBasisPoints: -10_000,
        headcount: 10_000_000,
        latestRound: `a${"b".repeat(79)}`,
        latestRoundOn: "2024-02-29",
      },
    });
    expect(result).toMatchObject({
      inputs: { clientStage: { headcount: 10_000_000 } },
    });
  });

  it("turns a failed query into the runtime error and leaks nothing", async () => {
    const execute = vi
      .fn<TalentRoleBriefQueryExecutor>()
      .mockRejectedValue(new Error("password=secret"));
    const port = createTalentRoleBriefRepository(
      execute,
      () => new Error("database unavailable"),
    );
    await expect(port.readTalentRoleBriefInputs(ids.role)).rejects.toThrow(
      "database unavailable",
    );
    await expect(
      port.readTalentRoleBriefInputsForMember(actor, ids.role),
    ).rejects.toThrow("database unavailable");
  });
});

describe("talent role brief Member read", () => {
  it("reads the same document and the correction's version", async () => {
    const { execute, port } = repository([
      loaded({
        ...readyJson,
        functionCorrection: "design",
        correctionLockVersion: 4,
      }),
    ]);
    const result = await port.readTalentRoleBriefInputsForMember(
      actor,
      ids.role,
    );
    expect(result).toMatchObject({
      correctionLockVersion: 4,
      inputs: { functionCorrection: "design", roleId: ids.role },
      outcome: "found",
    });
    expect(execute.mock.calls[0]![0].join("?")).toContain(
      "private.load_talent_role_brief_inputs_for_member(",
    );
    expect(execute.mock.calls[0]!.slice(1)).toEqual([
      ids.member,
      ids.user,
      ids.role,
    ]);
  });

  it("gives the version a cleared correction kept", async () => {
    expect(
      await repository([
        loaded({
          ...readyJson,
          correctionLockVersion: 5,
          functionCorrection: null,
        }),
      ]).port.readTalentRoleBriefInputsForMember(actor, ids.role),
    ).toMatchObject({
      correctionLockVersion: 5,
      inputs: { functionCorrection: null },
      outcome: "found",
    });
  });

  it("gives version 0 when there is no correction", async () => {
    expect(
      await repository([
        loaded(readyJson),
      ]).port.readTalentRoleBriefInputsForMember(actor, ids.role),
    ).toMatchObject({ correctionLockVersion: 0, outcome: "found" });
  });

  it("answers a refused Member and a missing Role without a document", async () => {
    expect(
      await repository([forbidden]).port.readTalentRoleBriefInputsForMember(
        actor,
        ids.role,
      ),
    ).toEqual({ outcome: "actor_forbidden" });
    expect(
      await repository([notFound]).port.readTalentRoleBriefInputsForMember(
        actor,
        ids.role,
      ),
    ).toEqual({ outcome: "role_not_found" });
    await refusedMemberRead([{ ...forbidden, inputsJson: readyJson }]);
    await refusedMemberRead([{ ...notFound, inputsJson: readyJson }]);
    await refusedMemberRead([{ ...loaded(readyJson), outcome: "unknown" }]);
    await refusedMemberRead([]);
    await refusedMemberRead([loaded({ ...readyJson, memberId: ids.member })]);
  });

  it("sends the actor in lowercase and refuses a malformed actor or Role before any query", async () => {
    const { execute, port } = repository([loaded(readyJson)]);
    await port.readTalentRoleBriefInputsForMember(
      {
        actorAuthUserId: ids.user.toUpperCase(),
        actorMemberId: ids.member.toUpperCase(),
      },
      ids.role.toUpperCase(),
    );
    expect(execute.mock.calls[0]!.slice(1)).toEqual([
      ids.member,
      ids.user,
      ids.role,
    ]);
    for (const [bad, role] of [
      [{ ...actor, actorMemberId: "not-a-uuid" }, ids.role],
      [{ ...actor, actorAuthUserId: "" }, ids.role],
      [actor, "not-a-uuid"],
    ] as const) {
      await expect(
        port.readTalentRoleBriefInputsForMember(bad, role),
      ).rejects.toThrow("database unavailable");
    }
    expect(execute).toHaveBeenCalledOnce();
  });
});

const command: SetTalentRoleFunctionCommand = {
  correlationId: ids.correlation,
  expectedLockVersion: 0,
  functionKey: "sales",
  roleId: ids.role,
};
const saved = (overrides: Record<string, unknown>) => ({
  functionKey: "sales",
  lockVersion: 1,
  outcome: "set",
  ...overrides,
});
const bare = (outcome: string) => ({
  functionKey: null,
  lockVersion: null,
  outcome,
});

function setWith(
  rows: unknown,
  overrides: Partial<SetTalentRoleFunctionCommand> = {},
) {
  return repository(rows).port.setTalentRoleFunction(actor, {
    ...command,
    ...overrides,
  } as never);
}

function refusedSet(rows: unknown, overrides: Record<string, unknown> = {}) {
  return expect(setWith(rows, overrides as never)).rejects.toThrow(
    "database unavailable",
  );
}

describe("talent role function correction", () => {
  it("sends the command as typed values", async () => {
    const { execute, port } = repository([saved({})]);
    await port.setTalentRoleFunction(
      {
        actorAuthUserId: ids.user.toUpperCase(),
        actorMemberId: ids.member.toUpperCase(),
      },
      { ...command, correlationId: ids.correlation.toUpperCase() },
    );
    const text = execute.mock.calls[0]![0].join("?");
    expect(text).toContain("private.set_talent_role_function(");
    expect(text).toContain("::pg_catalog.text");
    expect(text).toContain("::pg_catalog.int8");
    expect(execute.mock.calls[0]!.slice(1)).toEqual([
      ids.member,
      ids.user,
      ids.role,
      "sales",
      0,
      ids.correlation,
    ]);
  });

  it("reads a first correction, a change and every list key", async () => {
    expect(await setWith([saved({})])).toEqual({
      functionKey: "sales",
      lockVersion: 1,
      outcome: "set",
    });
    expect(
      await setWith([saved({ functionKey: "other", lockVersion: 3 })], {
        expectedLockVersion: 2,
        functionKey: "other",
      }),
    ).toEqual({ functionKey: "other", lockVersion: 3, outcome: "set" });
    for (const key of talentFunctionKeys) {
      expect(
        await setWith([saved({ functionKey: key })], { functionKey: key }),
      ).toMatchObject({ functionKey: key, outcome: "set" });
    }
  });

  it("reads a version the driver hands over as a bigint", async () => {
    expect(await setWith([saved({ lockVersion: 1n })])).toEqual({
      functionKey: "sales",
      lockVersion: 1,
      outcome: "set",
    });
  });

  it("reads a clear", async () => {
    expect(
      await setWith(
        [{ functionKey: null, lockVersion: 4, outcome: "cleared" }],
        {
          expectedLockVersion: 3,
          functionKey: null,
        },
      ),
    ).toEqual({ lockVersion: 4, outcome: "cleared" });
  });

  it("reads unchanged for the same function and for clearing when there is none", async () => {
    expect(
      await setWith([saved({ lockVersion: 4, outcome: "unchanged" })], {
        expectedLockVersion: 9,
      }),
    ).toEqual({ functionKey: "sales", lockVersion: 4, outcome: "unchanged" });
    expect(
      await setWith(
        [{ functionKey: null, lockVersion: 0, outcome: "unchanged" }],
        { functionKey: null },
      ),
    ).toEqual({ functionKey: null, lockVersion: 0, outcome: "unchanged" });
    expect(
      await setWith(
        [{ functionKey: null, lockVersion: 4, outcome: "unchanged" }],
        { expectedLockVersion: 9, functionKey: null },
      ),
    ).toEqual({ functionKey: null, lockVersion: 4, outcome: "unchanged" });
  });

  it("reads a conflict with the function and version now in force", async () => {
    expect(
      await setWith(
        [
          saved({
            functionKey: "finance",
            lockVersion: 2,
            outcome: "version_conflict",
          }),
        ],
        {},
      ),
    ).toEqual({
      functionKey: "finance",
      lockVersion: 2,
      outcome: "version_conflict",
    });
    expect(
      await setWith(
        [{ functionKey: null, lockVersion: 0, outcome: "version_conflict" }],
        { expectedLockVersion: 5 },
      ),
    ).toEqual({
      functionKey: null,
      lockVersion: 0,
      outcome: "version_conflict",
    });
  });

  it("reads the refusals", async () => {
    for (const outcome of [
      "actor_forbidden",
      "invalid_request",
      "role_not_found",
    ] as const) {
      expect(await setWith([bare(outcome)])).toEqual({ outcome });
    }
  });

  it("refuses a result that does not fit the outcome", async () => {
    for (const rows of [
      [],
      [saved({}), saved({})],
      [{ ...saved({}), extra: 1 }],
      [{ outcome: "set" }],
      [saved({ outcome: "unknown" })],
      [saved({ functionKey: "data" })],
      [saved({ functionKey: "finance" })],
      [saved({ lockVersion: 2 })],
      [saved({ lockVersion: 0 })],
      [saved({ functionKey: null })],
      [{ functionKey: "sales", lockVersion: 4, outcome: "cleared" }],
      [{ functionKey: null, lockVersion: 1, outcome: "cleared" }],
      [{ functionKey: null, lockVersion: 0, outcome: "cleared" }],
      [saved({ lockVersion: 0, outcome: "unchanged" })],
      [{ functionKey: null, lockVersion: 2, outcome: "unchanged" }],
      [saved({ functionKey: "finance", outcome: "unchanged" })],
      [saved({ lockVersion: 0, outcome: "version_conflict" })],
      [{ functionKey: null, lockVersion: 0, outcome: "version_conflict" }],
      [{ ...bare("invalid_request"), functionKey: "sales" }],
      [{ ...bare("role_not_found"), lockVersion: 1 }],
      [{ ...bare("actor_forbidden"), lockVersion: 0 }],
    ]) {
      await refusedSet(rows);
    }
    await refusedSet([saved({ lockVersion: 1, outcome: "version_conflict" })], {
      expectedLockVersion: 1,
    });
    await refusedSet([saved({})], { expectedLockVersion: 1 });
    await refusedSet(
      [{ functionKey: null, lockVersion: 4, outcome: "cleared" }],
      { expectedLockVersion: 4, functionKey: null },
    );
    await refusedSet([
      { functionKey: null, lockVersion: 4, outcome: "cleared" },
    ]);
    await refusedSet(null);
  });

  it("refuses a malformed command before any query", async () => {
    const { execute, port } = repository([saved({})]);
    for (const bad of [
      { ...command, roleId: "not-a-uuid" },
      { ...command, correlationId: "" },
      { ...command, functionKey: "data" },
      { ...command, functionKey: "Sales" },
      { ...command, functionKey: undefined },
      { ...command, expectedLockVersion: -1 },
      { ...command, expectedLockVersion: 1.5 },
      { ...command, expectedLockVersion: Number.NaN },
      { ...command, expectedLockVersion: Number.MAX_SAFE_INTEGER + 2 },
    ]) {
      await expect(
        port.setTalentRoleFunction(actor, bad as never),
      ).rejects.toThrow("database unavailable");
    }
    await expect(
      port.setTalentRoleFunction({ ...actor, actorMemberId: "x" }, command),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });

  it("turns a failed query into the runtime error and leaks nothing", async () => {
    const execute = vi
      .fn<TalentRoleBriefQueryExecutor>()
      .mockRejectedValue(new Error("password=secret"));
    const port = createTalentRoleBriefRepository(
      execute,
      () => new Error("database unavailable"),
    );
    await expect(port.setTalentRoleFunction(actor, command)).rejects.toThrow(
      "database unavailable",
    );
  });
});

describe("talent role brief runtime guard", () => {
  beforeEach(() => {
    prisma.disconnect.mockClear();
    prisma.query.mockReset();
  });

  it("serves the worker read to the worker runtime only", async () => {
    prisma.query.mockResolvedValueOnce([loaded(readyJson)]);
    const worker = createDatabase("postgresql://worker.invalid/db", {
      runtime: "worker",
    });
    await expect(
      worker.readTalentRoleBriefInputs(ids.role),
    ).resolves.toMatchObject({ outcome: "found" });
    await expect(
      worker.readTalentRoleBriefInputsForMember(actor, ids.role),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      worker.setTalentRoleFunction(actor, command),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await worker.close();
    await expect(
      worker.readTalentRoleBriefInputs(ids.role),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);

    const web = createDatabase("postgresql://web.invalid/db", {
      runtime: "web",
    });
    await expect(
      web.readTalentRoleBriefInputs(ids.role),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await web.close();
    expect(prisma.query).toHaveBeenCalledOnce();
  });

  it("serves the Member read and the correction to the web runtime only", async () => {
    prisma.query.mockResolvedValueOnce([loaded(readyJson)]);
    prisma.query.mockResolvedValueOnce([saved({})]);
    const web = createDatabase("postgresql://web.invalid/db", {
      runtime: "web",
    });
    await expect(
      web.readTalentRoleBriefInputsForMember(actor, ids.role),
    ).resolves.toMatchObject({ outcome: "found" });
    await expect(
      web.setTalentRoleFunction(actor, command),
    ).resolves.toMatchObject({ outcome: "set" });
    await web.close();
    await expect(
      web.readTalentRoleBriefInputsForMember(actor, ids.role),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.setTalentRoleFunction(actor, command),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
  });
});
