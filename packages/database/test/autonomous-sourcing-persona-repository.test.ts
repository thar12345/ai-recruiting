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

import type { CompleteAutonomousSourcingPersonaCommand } from "@provena/application";
import {
  createAutonomousSourcingPersonaWorkerRepository,
  createAutonomousSourcingSearchesRepository,
  type AutonomousSourcingPersonaQueryExecutor,
} from "../src/autonomous-sourcing-persona-repository.js";
import { createDatabase, RuntimeDatabaseError } from "../src/client.ts";

const ids = {
  aiRun: "12121212-1212-4212-8212-121212121212",
  claimToken: "22222222-2222-4222-8222-222222222222",
  cycle: "11111111-1111-4111-8111-111111111111",
  item: "13131313-1313-4313-8313-131313131313",
  member: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  persona: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  prompt: "a6000000-0000-4000-8000-000000000001",
  role: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  row: "44444444-4444-4444-8444-444444444444",
  secondRow: "45454545-4545-4545-8545-454545454545",
  secondTarget: "88888888-8888-4888-8888-888888888888",
  target: "55555555-5555-4555-8555-555555555555",
  user: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  version: "99999999-9999-4999-8999-999999999999",
};
const actor = { actorAuthUserId: ids.user, actorMemberId: ids.member };
const error = () => new Error("database unavailable");

const storedPersona = {
  company: { providerCompanyId: "exa-1", targetCompanyId: ids.target },
  education: null,
  employment: "current",
  experienceYears: { max: null, min: 5 },
  locations: [],
  minTenureMonths: 12,
  rationale: "Senior engineers who run payment systems.",
  schemaVersion: 1,
  sourceGroup: "mentioned",
  titles: ["Staff Engineer", "Engineering Manager"],
};
const cycleJson = {
  cycleId: ids.cycle,
  cycleNumber: 2,
  personasPlannedAt: "2026-11-19T17:00:00.123456+00:00",
  status: "planning",
  stopReason: null,
};
const ready = {
  attemptCount: 1,
  companyDomain: "stripe.com",
  companyName: "Stripe",
  cyclePersonaId: ids.row,
  persona: {
    createdAt: "2026-11-19T17:02:00.123456+00:00",
    cycleNumber: 2,
    origin: "agent",
    personaJson: storedPersona,
    personaVersionId: ids.persona,
    versionNumber: 2,
  },
  reused: false,
  skipReason: null,
  sourceGroup: "mentioned",
  status: "ready",
  targetCompanyId: ids.target,
  versionCount: 2,
};
const skipped = {
  attemptCount: 2,
  companyDomain: null,
  companyName: "Quill Data",
  cyclePersonaId: ids.secondRow,
  persona: null,
  reused: false,
  skipReason: "protected_attribute",
  sourceGroup: "mentioned",
  status: "skipped",
  targetCompanyId: ids.secondTarget,
  versionCount: 0,
};
const loaded = {
  cycleJson,
  outcome: "loaded",
  personasJson: [ready, skipped],
  promptAvailable: true,
  truncated: false,
};

function webRepository(rows: unknown) {
  const execute = vi
    .fn<AutonomousSourcingPersonaQueryExecutor>()
    .mockResolvedValue(rows);
  return {
    execute,
    port: createAutonomousSourcingSearchesRepository(execute, error),
  };
}
function workerRepository(rows: unknown) {
  const execute = vi
    .fn<AutonomousSourcingPersonaQueryExecutor>()
    .mockResolvedValue(rows);
  return {
    execute,
    port: createAutonomousSourcingPersonaWorkerRepository(execute, error),
  };
}
const read = (port: ReturnType<typeof webRepository>["port"]) =>
  port.loadAutonomousSourcingSearches(actor, ids.role);

describe("autonomous sourcing Searches read", () => {
  it("reads the cycle, the prompt switch and each company with its persona", async () => {
    const { execute, port } = webRepository([loaded]);

    expect(await read(port)).toEqual({
      outcome: "loaded",
      view: {
        companies: [
          {
            ...ready,
            persona: {
              createdAt: new Date("2026-11-19T17:02:00.123Z"),
              cycleNumber: 2,
              origin: "agent",
              persona: storedPersona,
              personaVersionId: ids.persona,
              versionNumber: 2,
            },
          },
          skipped,
        ],
        cycle: {
          ...cycleJson,
          personasPlannedAt: new Date("2026-11-19T17:00:00.123Z"),
        },
        promptAvailable: true,
        truncated: false,
      },
    });
    expect(execute).toHaveBeenCalledOnce();
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.member,
      ids.user,
      ids.role,
    ]);
  });

  it("reads a Role that has never run a cycle, with the prompt off", async () => {
    const { port } = webRepository([
      {
        ...loaded,
        cycleJson: null,
        personasJson: [],
        promptAvailable: false,
      },
    ]);
    expect(await read(port)).toEqual({
      outcome: "loaded",
      view: {
        companies: [],
        cycle: null,
        promptAvailable: false,
        truncated: false,
      },
    });
  });

  it("reads a reused company, a stopped cycle and every closed status", async () => {
    const reused = {
      ...ready,
      attemptCount: 0,
      persona: { ...ready.persona, origin: "human_edit", cycleNumber: null },
      reused: true,
    };
    const others = ["pending", "drafting", "not_reached"].map(
      (status, index) => ({
        ...skipped,
        attemptCount: 0,
        cyclePersonaId: `${index}0000000-0000-4000-8000-000000000000`,
        skipReason: null,
        status,
        targetCompanyId: `${index}1000000-0000-4000-8000-000000000000`,
      }),
    );
    const stopped = {
      ...cycleJson,
      status: "completed",
      stopReason: "persona_prompt_unavailable",
    };
    const { port } = webRepository([
      {
        ...loaded,
        cycleJson: stopped,
        personasJson: [reused, ...others],
      },
    ]);
    const result = await read(port);
    expect(result).toMatchObject({
      outcome: "loaded",
      view: {
        companies: [
          { reused: true, status: "ready" },
          { status: "pending" },
          { status: "drafting" },
          { status: "not_reached" },
        ],
        cycle: { stopReason: "persona_prompt_unavailable" },
      },
    });
    for (const stopReason of [
      "persona_agent_unavailable",
      "persona_budget_exhausted",
      "sourcing_search_active",
      "search_budget_exhausted",
      "judge_prompt_unavailable",
      "judge_unavailable",
      "judge_budget_exhausted",
    ]) {
      const { port: next } = webRepository([
        { ...loaded, cycleJson: { ...stopped, stopReason } },
      ]);
      await expect(read(next)).resolves.toMatchObject({ outcome: "loaded" });
    }
  });

  it("returns the refusals without a view", async () => {
    for (const outcome of ["actor_forbidden", "role_not_found"] as const) {
      const { port } = webRepository([
        {
          cycleJson: null,
          outcome,
          personasJson: null,
          promptAvailable: null,
          truncated: null,
        },
      ]);
      expect(await read(port)).toEqual({ outcome });
    }
  });

  it("refuses a refusal that carries data and an unknown outcome", async () => {
    for (const row of [
      { ...loaded, outcome: "actor_forbidden" },
      { ...loaded, outcome: "granted" },
    ]) {
      const { port } = webRepository([row]);
      await expect(read(port)).rejects.toThrow("database unavailable");
    }
  });

  it("makes no query for a malformed identifier", async () => {
    const { execute, port } = webRepository([loaded]);
    await expect(
      port.loadAutonomousSourcingSearches(actor, "not-a-uuid"),
    ).rejects.toThrow("database unavailable");
    await expect(
      port.loadAutonomousSourcingSearches(
        { ...actor, actorMemberId: "nope" },
        ids.role,
      ),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });

  it("normalizes identifiers to lowercase before the query", async () => {
    const { execute, port } = webRepository([loaded]);
    await port.loadAutonomousSourcingSearches(
      { actorAuthUserId: ids.user.toUpperCase(), actorMemberId: ids.member },
      ids.role.toUpperCase(),
    );
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.member,
      ids.user,
      ids.role,
    ]);
  });

  it("throws when the database fails", async () => {
    const execute = vi
      .fn<AutonomousSourcingPersonaQueryExecutor>()
      .mockRejectedValue(new Error("secret detail"));
    const port = createAutonomousSourcingSearchesRepository(execute, error);
    await expect(read(port)).rejects.toThrow("database unavailable");
  });

  it.each([
    ["an extra key on a company", { ...ready, extra: 1 }],
    ["a missing key on a company", { ...ready, versionCount: undefined }],
    ["an unknown company status", { ...skipped, status: "paused" }],
    ["an unknown skip reason", { ...skipped, skipReason: "bored" }],
    [
      "a skip reason on a company that is not skipped",
      { ...ready, skipReason: "interrupted" },
    ],
    ["a skipped company with no reason", { ...skipped, skipReason: null }],
    ["a ready company with no persona", { ...ready, persona: null }],
    [
      "a persona on a company that is not ready",
      { ...skipped, persona: ready.persona },
    ],
    ["a reused company that made an attempt", { ...ready, reused: true }],
    ["three attempts", { ...skipped, attemptCount: 3 }],
    [
      "a persona stored for another company",
      {
        ...ready,
        persona: {
          ...ready.persona,
          personaJson: {
            ...storedPersona,
            company: {
              ...storedPersona.company,
              targetCompanyId: ids.secondTarget,
            },
          },
        },
      },
    ],
    [
      "a persona of another source group",
      {
        ...ready,
        persona: {
          ...ready.persona,
          personaJson: { ...storedPersona, sourceGroup: "market" },
        },
      },
    ],
    ["a version number past the version count", { ...ready, versionCount: 1 }],
    ["an empty domain", { ...skipped, companyDomain: "" }],
    ["a company with a bad id", { ...skipped, cyclePersonaId: "nope" }],
  ])("refuses %s", async (_name, company) => {
    const { port } = webRepository([{ ...loaded, personasJson: [company] }]);
    await expect(read(port)).rejects.toThrow("database unavailable");
  });

  it.each([
    ["an extra key", { ...storedPersona, age: 30 }],
    ["a missing key", { ...storedPersona, rationale: undefined }],
    ["schema version 2", { ...storedPersona, schemaVersion: 2 }],
    [
      "an employment outside the closed set",
      { ...storedPersona, employment: "retired" },
    ],
    ["no titles", { ...storedPersona, titles: [] }],
    [
      "nine titles",
      {
        ...storedPersona,
        titles: Array.from({ length: 9 }, (_, i) => `T${i}`),
      },
    ],
    [
      "six locations",
      {
        ...storedPersona,
        locations: Array.from({ length: 6 }, (_, i) => `L${i}`),
      },
    ],
    ["a padded title", { ...storedPersona, titles: [" Staff Engineer"] }],
    [
      "a range that ends before it starts",
      { ...storedPersona, experienceYears: { max: 2, min: 5 } },
    ],
    [
      "a fractional year",
      { ...storedPersona, experienceYears: { max: null, min: 1.5 } },
    ],
    ["a tenure past ten years", { ...storedPersona, minTenureMonths: 121 }],
    ["an empty education", { ...storedPersona, education: "" }],
    [
      "a rationale with a line break",
      { ...storedPersona, rationale: "One.\nTwo." },
    ],
    ["an empty rationale", { ...storedPersona, rationale: "" }],
    [
      "a company with an extra key",
      { ...storedPersona, company: { ...storedPersona.company, x: 1 } },
    ],
    [
      "a company with a bad id",
      {
        ...storedPersona,
        company: { ...storedPersona.company, targetCompanyId: "nope" },
      },
    ],
  ])("refuses a malformed stored persona: %s", async (_name, personaJson) => {
    const { port } = webRepository([
      {
        ...loaded,
        personasJson: [
          { ...ready, persona: { ...ready.persona, personaJson } },
        ],
      },
    ]);
    await expect(read(port)).rejects.toThrow("database unavailable");
  });

  it.each([
    ["an unknown cycle status", { ...cycleJson, status: "running" }],
    [
      "an unknown stop reason",
      { ...cycleJson, status: "completed", stopReason: "made_up" },
    ],
    [
      "a stop reason on an open cycle",
      { ...cycleJson, stopReason: "persona_budget_exhausted" },
    ],
    ["a plan on a queued cycle", { ...cycleJson, status: "queued" }],
    ["an extra key", { ...cycleJson, extra: 1 }],
  ])("refuses a cycle with %s", async (_name, cycle) => {
    const { port } = webRepository([{ ...loaded, cycleJson: cycle }]);
    await expect(read(port)).rejects.toThrow("database unavailable");
  });

  it("refuses a list without a cycle, duplicates, an untruncated flag mismatch and bad shapes", async () => {
    for (const row of [
      { ...loaded, cycleJson: null },
      { ...loaded, personasJson: [skipped, skipped] },
      { ...loaded, truncated: true },
      { ...loaded, personasJson: "nope" },
      { ...loaded, personasJson: Array.from({ length: 201 }, () => skipped) },
      { ...loaded, promptAvailable: "yes" },
      { ...loaded, extra: true },
    ]) {
      const { port } = webRepository([row]);
      await expect(read(port)).rejects.toThrow("database unavailable");
    }
    const { port: none } = webRepository([]);
    await expect(read(none)).rejects.toThrow("database unavailable");
    const { port: two } = webRepository([loaded, loaded]);
    await expect(read(two)).rejects.toThrow("database unavailable");
  });
});

const claimRow = {
  claimToken: ids.claimToken,
  cycleId: ids.cycle,
  leaseExpiresAt: new Date("2026-11-19T17:11:00.000Z"),
  outcome: "claimed",
  pendingJson: [
    { attemptCount: 0, cyclePersonaId: ids.row, targetCompanyId: ids.target },
    {
      attemptCount: 1,
      cyclePersonaId: ids.secondRow,
      targetCompanyId: ids.secondTarget,
    },
  ],
};
const items = [{ itemId: ids.item, text: "Based in London" }];
const beginRow = {
  aiRunId: ids.aiRun,
  attemptNumber: 1,
  inputJson: {
    feedback: { learnings: [], previousPersona: null, rejectClusters: [] },
    roleBrain: {
      locationRule: items,
      mustHave: [],
      seniority: items,
      targetBackground: [],
    },
    roleTitle: "Staff Engineer",
    targetCompany: { domain: "stripe.com", name: "Stripe" },
  },
  model: "gpt-5.6-luna",
  outcome: "admitted",
  outputSchemaJson: { type: "object" },
  promptTemplate: "Write one persona.",
  promptVersionId: ids.prompt,
  reasoningEffort: "low",
  seniorityBand: null,
  targetJson: {
    providerCompanyId: "exa-1",
    sourceGroup: "mentioned",
    targetCompanyId: ids.target,
  },
};
const refusedBegin = (outcome: string) => ({
  aiRunId: null,
  attemptNumber: null,
  inputJson: null,
  model: null,
  outcome,
  outputSchemaJson: null,
  promptTemplate: null,
  promptVersionId: null,
  reasoningEffort: null,
  seniorityBand: null,
  targetJson: null,
});
const succeededCommand: CompleteAutonomousSourcingPersonaCommand = {
  aiRunId: ids.aiRun,
  cost: { costMicroUsd: 2_500, status: "calculated" },
  errorCode: null,
  inputTokenCount: 420,
  outcome: "succeeded",
  outputTokenCount: 160,
  persona: storedPersona as never,
};

describe("autonomous sourcing persona gate and claim", () => {
  it("reads the gate outcomes and the prompt id", async () => {
    const available = workerRepository([
      { outcome: "available", promptVersionId: ids.prompt },
    ]);
    expect(
      await available.port.checkAutonomousSourcingPersonaPrompt(ids.cycle),
    ).toEqual({ outcome: "available", promptVersionId: ids.prompt });
    expect(available.execute.mock.calls[0]?.slice(1)).toEqual([ids.cycle]);
    for (const outcome of ["unavailable", "stale", "not_found"] as const) {
      const { port } = workerRepository([{ outcome, promptVersionId: null }]);
      expect(
        await port.checkAutonomousSourcingPersonaPrompt(ids.cycle),
      ).toEqual({
        outcome,
      });
    }
  });

  it("refuses a gate row that is unavailable but names a prompt, and an unknown outcome", async () => {
    for (const row of [
      { outcome: "unavailable", promptVersionId: ids.prompt },
      { outcome: "available", promptVersionId: null },
      { outcome: "maybe", promptVersionId: null },
    ]) {
      const { port } = workerRepository([row]);
      await expect(
        port.checkAutonomousSourcingPersonaPrompt(ids.cycle),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("reads a claim with its pending companies in order", async () => {
    const { execute, port } = workerRepository([claimRow]);
    expect(await port.claimAutonomousSourcingPersonaStage(ids.cycle)).toEqual({
      claimToken: ids.claimToken,
      cycleId: ids.cycle,
      leaseExpiresAt: "2026-11-19T17:11:00.000Z",
      outcome: "claimed",
      pending: claimRow.pendingJson,
    });
    expect(execute.mock.calls[0]?.slice(1)).toEqual([ids.cycle]);
  });

  it("reads busy, stale and not found claims", async () => {
    const empty = { claimToken: null, pendingJson: null };
    const cases = [
      [
        {
          ...empty,
          cycleId: ids.cycle,
          leaseExpiresAt: new Date("2026-11-19T17:11:00.000Z"),
          outcome: "busy",
        },
        { outcome: "busy", retryAt: "2026-11-19T17:11:00.000Z" },
      ],
      [
        {
          ...empty,
          cycleId: ids.cycle,
          leaseExpiresAt: null,
          outcome: "stale",
        },
        { outcome: "stale" },
      ],
      [
        { ...empty, cycleId: null, leaseExpiresAt: null, outcome: "not_found" },
        { outcome: "not_found" },
      ],
    ] as const;
    for (const [row, expected] of cases) {
      const { port } = workerRepository([row]);
      expect(await port.claimAutonomousSourcingPersonaStage(ids.cycle)).toEqual(
        expected,
      );
    }
  });

  it.each([
    [
      "a claim with a bad attempt count",
      {
        ...claimRow,
        pendingJson: [{ ...claimRow.pendingJson[0], attemptCount: 2 }],
      },
    ],
    [
      "duplicate companies",
      {
        ...claimRow,
        pendingJson: [claimRow.pendingJson[0], claimRow.pendingJson[0]],
      },
    ],
    ["a claim without a pending list", { ...claimRow, pendingJson: null }],
    [
      "more than 200 pending",
      {
        ...claimRow,
        pendingJson: Array.from({ length: 201 }, (_, i) => ({
          attemptCount: 0,
          cyclePersonaId: `${String(i).padStart(8, "0")}-0000-4000-8000-000000000000`,
          targetCompanyId: `${String(i).padStart(8, "0")}-1000-4000-8000-000000000000`,
        })),
      },
    ],
    [
      "a stale claim carrying a token",
      { ...claimRow, outcome: "stale", leaseExpiresAt: null },
    ],
    ["an unknown outcome", { ...claimRow, outcome: "taken" }],
  ])("refuses %s", async (_name, row) => {
    const { port } = workerRepository([row]);
    await expect(
      port.claimAutonomousSourcingPersonaStage(ids.cycle),
    ).rejects.toThrow("database unavailable");
  });

  it("makes no query for a malformed cycle id", async () => {
    const { execute, port } = workerRepository([claimRow]);
    await expect(
      port.claimAutonomousSourcingPersonaStage("nope"),
    ).rejects.toThrow("database unavailable");
    await expect(
      port.checkAutonomousSourcingPersonaPrompt("nope"),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("autonomous sourcing persona begin", () => {
  const command = {
    claimToken: ids.claimToken,
    cycleId: ids.cycle,
    cyclePersonaId: ids.row,
  };

  it("reads an admitted attempt with the stored prompt, the input and the target apart", async () => {
    const { execute, port } = workerRepository([beginRow]);
    expect(await port.beginAutonomousSourcingPersona(command)).toEqual({
      aiRunId: ids.aiRun,
      attemptNumber: 1,
      input: beginRow.inputJson,
      jsonSchema: { type: "object" },
      model: "gpt-5.6-luna",
      outcome: "admitted",
      promptTemplate: "Write one persona.",
      promptVersionId: ids.prompt,
      reasoningEffort: "low",
      seniorityBand: null,
      target: beginRow.targetJson,
    });
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.cycle,
      ids.claimToken,
      ids.row,
    ]);
    const sql = (execute.mock.calls[0]?.[0] as readonly string[]).join("");
    expect(sql).toContain("private.begin_autonomous_sourcing_persona_v3(");
    expect(sql).not.toContain("persona_v2(");
    expect(sql).toContain('begun.seniority_band_json as "seniorityBand"');
  });

  it("reads the seniority band of the pinned Role Brain version, and no band as null", async () => {
    const band = {
      levelMax: "senior",
      levelMin: "mid",
      yearsMax: 10,
      yearsMin: 3,
    };
    const { port } = workerRepository([{ ...beginRow, seniorityBand: band }]);
    const begun = await port.beginAutonomousSourcingPersona(command);
    expect(begun).toMatchObject({ outcome: "admitted", seniorityBand: band });
    expect(
      begun.outcome === "admitted" && Object.isFrozen(begun.seniorityBand),
    ).toBe(true);
    const bandless = workerRepository([{ ...beginRow, seniorityBand: null }]);
    await expect(
      bandless.port.beginAutonomousSourcingPersona(command),
    ).resolves.toMatchObject({ outcome: "admitted", seniorityBand: null });
  });

  it("reads the feedback of a prompt that reads it: the previous persona, the clusters and the learnings", async () => {
    const feedback = {
      learnings: ["Prefer people who ran an on-call rota."],
      previousPersona: {
        education: null,
        employment: "current",
        experienceYears: { max: null, min: 5 },
        locations: ["London"],
        minTenureMonths: 12,
        titles: ["Staff Engineer"],
      },
      rejectClusters: [
        { ofRejects: 4, reason: "job_hopper", rejects: 3 },
        { ofRejects: 4, reason: "location", rejects: 2 },
      ],
    };
    const { port } = workerRepository([
      { ...beginRow, inputJson: { ...beginRow.inputJson, feedback } },
    ]);
    const begun = await port.beginAutonomousSourcingPersona(command);
    expect(begun).toMatchObject({ input: { feedback }, outcome: "admitted" });
  });

  it("reads an attempt with no stored effort", async () => {
    const { port } = workerRepository([{ ...beginRow, reasoningEffort: null }]);
    await expect(
      port.beginAutonomousSourcingPersona(command),
    ).resolves.toMatchObject({
      reasoningEffort: null,
    });
  });

  it("reads every closed refusal", async () => {
    for (const outcome of [
      "invalid_request",
      "stale",
      "not_found",
      "already_settled",
      "not_enabled",
      "role_inactive",
      "prompt_unavailable",
      "cycle_cap_reached",
      "monthly_cap_reached",
    ]) {
      const { port } = workerRepository([refusedBegin(outcome)]);
      expect(await port.beginAutonomousSourcingPersona(command)).toEqual({
        outcome,
      });
    }
  });

  it.each([
    [
      "a refusal that carries a run",
      { ...refusedBegin("stale"), aiRunId: ids.aiRun },
    ],
    ["an unknown outcome", refusedBegin("shrug")],
    ["a schema that is not an object", { ...beginRow, outputSchemaJson: [] }],
    ["an attempt number of three", { ...beginRow, attemptNumber: 3 }],
    ["an unknown effort", { ...beginRow, reasoningEffort: "extreme" }],
    [
      "an input with an extra key",
      { ...beginRow, inputJson: { ...beginRow.inputJson, extra: 1 } },
    ],
    [
      "an item with an extra key",
      {
        ...beginRow,
        inputJson: {
          ...beginRow.inputJson,
          roleBrain: {
            ...beginRow.inputJson.roleBrain,
            seniority: [{ ...items[0], x: 1 }],
          },
        },
      },
    ],
    [
      "twenty-one items",
      {
        ...beginRow,
        inputJson: {
          ...beginRow.inputJson,
          roleBrain: {
            ...beginRow.inputJson.roleBrain,
            mustHave: Array.from({ length: 21 }, () => items[0]),
          },
        },
      },
    ],
    [
      "an item over 1,000 characters",
      {
        ...beginRow,
        inputJson: {
          ...beginRow.inputJson,
          roleBrain: {
            ...beginRow.inputJson.roleBrain,
            mustHave: [{ itemId: ids.item, text: "x".repeat(1_001) }],
          },
        },
      },
    ],
    [
      "an empty domain",
      {
        ...beginRow,
        inputJson: {
          ...beginRow.inputJson,
          targetCompany: { domain: "", name: "Stripe" },
        },
      },
    ],
    [
      "a target with an unknown source group",
      {
        ...beginRow,
        targetJson: { ...beginRow.targetJson, sourceGroup: "guessed" },
      },
    ],
    [
      "a target with a long provider id",
      {
        ...beginRow,
        targetJson: {
          ...beginRow.targetJson,
          providerCompanyId: "x".repeat(65),
        },
      },
    ],
    [
      "an input of the first door, without feedback",
      {
        ...beginRow,
        inputJson: {
          roleBrain: beginRow.inputJson.roleBrain,
          roleTitle: "Staff Engineer",
          targetCompany: { domain: "stripe.com", name: "Stripe" },
        },
      },
    ],
    [
      "feedback with an extra key",
      {
        ...beginRow,
        inputJson: {
          ...beginRow.inputJson,
          feedback: { ...beginRow.inputJson.feedback, notes: [] },
        },
      },
    ],
    [
      "a reject note in the feedback",
      {
        ...beginRow,
        inputJson: {
          ...beginRow.inputJson,
          feedback: { ...beginRow.inputJson.feedback, rejectNotes: ["x"] },
        },
      },
    ],
    [
      "a cluster for a pick a persona cannot act on",
      {
        ...beginRow,
        inputJson: {
          ...beginRow.inputJson,
          feedback: {
            ...beginRow.inputJson.feedback,
            rejectClusters: [{ ofRejects: 3, reason: "other", rejects: 3 }],
          },
        },
      },
    ],
    [
      "a cluster with more rejects than all rejects",
      {
        ...beginRow,
        inputJson: {
          ...beginRow.inputJson,
          feedback: {
            ...beginRow.inputJson.feedback,
            rejectClusters: [{ ofRejects: 2, reason: "location", rejects: 3 }],
          },
        },
      },
    ],
    [
      "the same cluster twice",
      {
        ...beginRow,
        inputJson: {
          ...beginRow.inputJson,
          feedback: {
            ...beginRow.inputJson.feedback,
            rejectClusters: [
              { ofRejects: 4, reason: "location", rejects: 3 },
              { ofRejects: 4, reason: "location", rejects: 3 },
            ],
          },
        },
      },
    ],
    [
      "a cluster with a note key",
      {
        ...beginRow,
        inputJson: {
          ...beginRow.inputJson,
          feedback: {
            ...beginRow.inputJson.feedback,
            rejectClusters: [
              { note: "x", ofRejects: 3, reason: "location", rejects: 3 },
            ],
          },
        },
      },
    ],
    [
      "a learnings line that is not text",
      {
        ...beginRow,
        inputJson: {
          ...beginRow.inputJson,
          feedback: { ...beginRow.inputJson.feedback, learnings: [7] },
        },
      },
    ],
    [
      "a learnings line over 300 characters",
      {
        ...beginRow,
        inputJson: {
          ...beginRow.inputJson,
          feedback: {
            ...beginRow.inputJson.feedback,
            learnings: ["x".repeat(301)],
          },
        },
      },
    ],
    [
      "fifty-one learnings lines",
      {
        ...beginRow,
        inputJson: {
          ...beginRow.inputJson,
          feedback: {
            ...beginRow.inputJson.feedback,
            learnings: Array.from({ length: 51 }, () => "A line."),
          },
        },
      },
    ],
    [
      "a previous persona with an extra key",
      {
        ...beginRow,
        inputJson: {
          ...beginRow.inputJson,
          feedback: {
            ...beginRow.inputJson.feedback,
            previousPersona: {
              education: null,
              employment: "current",
              experienceYears: { max: null, min: 5 },
              locations: [],
              minTenureMonths: 12,
              rationale: "prose",
              titles: ["Staff Engineer"],
            },
          },
        },
      },
    ],
    [
      "a previous persona with no title",
      {
        ...beginRow,
        inputJson: {
          ...beginRow.inputJson,
          feedback: {
            ...beginRow.inputJson.feedback,
            previousPersona: {
              education: null,
              employment: "current",
              experienceYears: { max: null, min: 5 },
              locations: [],
              minTenureMonths: 12,
              titles: [],
            },
          },
        },
      },
    ],
    ["a missing prompt template", { ...beginRow, promptTemplate: "" }],
    [
      "a refusal that carries a band",
      {
        ...refusedBegin("stale"),
        seniorityBand: {
          levelMax: "senior",
          levelMin: "mid",
          yearsMax: 10,
          yearsMin: 3,
        },
      },
    ],
    [
      "a row from the version-2 door, with no band key",
      Object.fromEntries(
        Object.entries(beginRow).filter(([key]) => key !== "seniorityBand"),
      ),
    ],
    [
      "a band that is not an object",
      { ...beginRow, seniorityBand: "mid to senior" },
    ],
    [
      "a band with a missing key",
      {
        ...beginRow,
        seniorityBand: { levelMax: "senior", levelMin: "mid", yearsMin: 3 },
      },
    ],
    [
      "a band with an extra key",
      {
        ...beginRow,
        seniorityBand: {
          levelMax: "senior",
          levelMin: "mid",
          note: "x",
          yearsMax: 10,
          yearsMin: 3,
        },
      },
    ],
    [
      "a band whose minimum level is above its maximum",
      {
        ...beginRow,
        seniorityBand: {
          levelMax: "mid",
          levelMin: "senior",
          yearsMax: 10,
          yearsMin: 3,
        },
      },
    ],
    [
      "a band with a level off the ladder",
      {
        ...beginRow,
        seniorityBand: {
          levelMax: "principal",
          levelMin: "mid",
          yearsMax: 10,
          yearsMin: 3,
        },
      },
    ],
    [
      "a band of more than fifty years",
      {
        ...beginRow,
        seniorityBand: {
          levelMax: "senior",
          levelMin: "mid",
          yearsMax: 51,
          yearsMin: 3,
        },
      },
    ],
    [
      "a band with fractional years",
      {
        ...beginRow,
        seniorityBand: {
          levelMax: "senior",
          levelMin: "mid",
          yearsMax: 10.5,
          yearsMin: 3,
        },
      },
    ],
    [
      "a band whose minimum years are above its maximum",
      {
        ...beginRow,
        seniorityBand: {
          levelMax: "senior",
          levelMin: "mid",
          yearsMax: 3,
          yearsMin: 10,
        },
      },
    ],
  ])("refuses %s", async (_name, row) => {
    const { port } = workerRepository([row]);
    await expect(port.beginAutonomousSourcingPersona(command)).rejects.toThrow(
      "database unavailable",
    );
  });

  it("makes no query for a malformed identifier", async () => {
    const { execute, port } = workerRepository([beginRow]);
    for (const bad of [
      { ...command, cycleId: "nope" },
      { ...command, claimToken: "nope" },
      { ...command, cyclePersonaId: "nope" },
    ]) {
      await expect(port.beginAutonomousSourcingPersona(bad)).rejects.toThrow(
        "database unavailable",
      );
    }
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("autonomous sourcing persona complete", () => {
  it("sends the persona as JSON with the priced cost, and reads the saved version", async () => {
    const { execute, port } = workerRepository([
      {
        outcome: "recorded",
        personaVersionId: ids.version,
        rowStatus: "ready",
        versionNumber: 2,
      },
    ]);
    expect(
      await port.completeAutonomousSourcingPersona(succeededCommand),
    ).toEqual({
      outcome: "recorded",
      personaVersionId: ids.version,
      rowStatus: "ready",
      versionNumber: 2,
    });
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.aiRun,
      "succeeded",
      JSON.stringify(storedPersona),
      null,
      420,
      160,
      2_500,
      "calculated",
    ]);
  });

  it("sends an unpriced or unknown cost with no amount and a failure with its code", async () => {
    const { execute, port } = workerRepository([
      {
        outcome: "recorded",
        personaVersionId: null,
        rowStatus: "pending",
        versionNumber: null,
      },
    ]);
    await port.completeAutonomousSourcingPersona({
      aiRunId: ids.aiRun,
      cost: { status: "unpriced" },
      errorCode: "provider_rate_limited",
      inputTokenCount: 0,
      outcome: "provider_failed",
      outputTokenCount: 0,
      persona: null,
    });
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.aiRun,
      "provider_failed",
      null,
      "provider_rate_limited",
      0,
      0,
      null,
      "unpriced",
    ]);
  });

  it("reads replayed, stale, invalid and not found results", async () => {
    const written = {
      personaVersionId: null,
      rowStatus: null,
      versionNumber: null,
    };
    for (const outcome of ["stale", "invalid_request", "not_found"] as const) {
      const { port } = workerRepository([{ ...written, outcome }]);
      expect(
        await port.completeAutonomousSourcingPersona(succeededCommand),
      ).toEqual({ outcome });
    }
    const { port } = workerRepository([
      {
        outcome: "replayed",
        personaVersionId: null,
        rowStatus: "skipped",
        versionNumber: null,
      },
    ]);
    expect(
      await port.completeAutonomousSourcingPersona(succeededCommand),
    ).toEqual({
      outcome: "replayed",
      personaVersionId: null,
      rowStatus: "skipped",
      versionNumber: null,
    });
  });

  it.each([
    [
      "a version number without a version",
      {
        outcome: "recorded",
        personaVersionId: null,
        rowStatus: "ready",
        versionNumber: 1,
      },
    ],
    [
      "a stale result that carries a version",
      {
        outcome: "stale",
        personaVersionId: ids.version,
        rowStatus: null,
        versionNumber: 1,
      },
    ],
    [
      "an unknown row status",
      {
        outcome: "recorded",
        personaVersionId: null,
        rowStatus: "sleeping",
        versionNumber: null,
      },
    ],
    [
      "an unknown outcome",
      {
        outcome: "kept",
        personaVersionId: null,
        rowStatus: null,
        versionNumber: null,
      },
    ],
  ])("refuses %s", async (_name, row) => {
    const { port } = workerRepository([row]);
    await expect(
      port.completeAutonomousSourcingPersona(succeededCommand),
    ).rejects.toThrow("database unavailable");
  });

  it.each([
    ["a bad run id", { ...succeededCommand, aiRunId: "nope" }],
    [
      "an unknown outcome",
      { ...succeededCommand, outcome: "shrugged" as never },
    ],
    ["a success with no persona", { ...succeededCommand, persona: null }],
    [
      "a failure that carries a persona",
      { ...succeededCommand, outcome: "output_invalid" as const },
    ],
    [
      "a provider failure with no code",
      {
        ...succeededCommand,
        outcome: "provider_failed" as const,
        persona: null,
      },
    ],
    [
      "an unknown provider code",
      {
        ...succeededCommand,
        errorCode: "provider_gone" as never,
        outcome: "provider_failed" as const,
        persona: null,
      },
    ],
    [
      "invalid output with a provider code",
      {
        ...succeededCommand,
        errorCode: "provider_timeout" as const,
        outcome: "output_invalid" as const,
        persona: null,
      },
    ],
    ["a negative token count", { ...succeededCommand, inputTokenCount: -1 }],
    [
      "a fractional token count",
      { ...succeededCommand, outputTokenCount: 1.5 },
    ],
    [
      "a negative cost",
      {
        ...succeededCommand,
        cost: { costMicroUsd: -1, status: "calculated" as const },
      },
    ],
    [
      "an unknown cost status",
      { ...succeededCommand, cost: { status: "free" } as never },
    ],
  ])("makes no query for %s", async (_name, command) => {
    const { execute, port } = workerRepository([]);
    await expect(
      port.completeAutonomousSourcingPersona(command),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("autonomous sourcing persona runtime guards", () => {
  beforeEach(() => {
    prisma.query.mockReset();
  });

  const url = "postgresql://synthetic:synthetic@127.0.0.1:1/synthetic";
  const beginCommand = {
    claimToken: ids.claimToken,
    cycleId: ids.cycle,
    cyclePersonaId: ids.row,
  };
  const workerCalls = (database: ReturnType<typeof createDatabase>) => [
    () => database.checkAutonomousSourcingPersonaPrompt(ids.cycle),
    () => database.claimAutonomousSourcingPersonaStage(ids.cycle),
    () => database.beginAutonomousSourcingPersona(beginCommand),
    () => database.completeAutonomousSourcingPersona(succeededCommand),
  ];

  it("keeps the Searches read to the web runtime and the persona doors to the worker runtime", async () => {
    for (const runtime of [
      "worker",
      "worker-readiness",
      "web-readiness",
    ] as const) {
      const database = createDatabase(url, { runtime });
      await expect(
        database.loadAutonomousSourcingSearches(actor, ids.role),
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
      web.loadAutonomousSourcingSearches(actor, ids.role),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    const worker = createDatabase(url, { runtime: "worker" });
    await worker.close();
    for (const call of workerCalls(worker)) {
      await expect(call()).rejects.toBeInstanceOf(RuntimeDatabaseError);
    }
    expect(prisma.query).not.toHaveBeenCalled();
  });
});

describe("autonomous sourcing persona begin counts text in code points", () => {
  const command = {
    claimToken: ids.claimToken,
    cycleId: ids.cycle,
    cyclePersonaId: ids.row,
  };
  // One code point that takes two UTF-16 units.
  const astral = (count: number) => "😀".repeat(count);
  const begin = (inputJson: Record<string, unknown>) =>
    workerRepository([
      { ...beginRow, inputJson: { ...beginRow.inputJson, ...inputJson } },
    ]).port.beginAutonomousSourcingPersona(command);

  it("reads a learnings line and a Role Brain item of astral text at their limits", async () => {
    const roleBrain = {
      ...beginRow.inputJson.roleBrain,
      locationRule: [{ itemId: ids.item, text: astral(1_000) }],
    };
    const feedback = {
      ...beginRow.inputJson.feedback,
      learnings: [astral(300)],
    };
    expect(await begin({ feedback, roleBrain })).toMatchObject({
      input: { feedback, roleBrain },
      outcome: "admitted",
    });
  });

  it("refuses each one code point past its limit", async () => {
    await expect(
      begin({
        feedback: {
          ...beginRow.inputJson.feedback,
          learnings: [astral(301)],
        },
      }),
    ).rejects.toThrow();
    await expect(
      begin({
        roleBrain: {
          ...beginRow.inputJson.roleBrain,
          locationRule: [{ itemId: ids.item, text: astral(1_001) }],
        },
      }),
    ).rejects.toThrow();
  });
});
