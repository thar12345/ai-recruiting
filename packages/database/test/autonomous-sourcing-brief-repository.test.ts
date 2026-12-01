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

import type { SaveAutonomousSourcingBriefSnapshotCommand } from "@provena/application";
import {
  autonomousSourcingBriefFingerprint,
  buildAutonomousSourcingBrief,
  type AutonomousSourcingBrief,
  type AutonomousSourcingBriefInputs,
} from "@provena/domain";

import {
  createAutonomousSourcingBriefRepository,
  type AutonomousSourcingBriefQueryExecutor,
} from "../src/autonomous-sourcing/brief-repository.ts";
import { createDatabase, RuntimeDatabaseError } from "../src/client.ts";

const ids = {
  brief: "55555555-5555-4555-8555-555555555555",
  company: "22222222-2222-4222-8222-222222222222",
  companyBrain: "44444444-4444-4444-8444-444444444444",
  other: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  role: "11111111-1111-4111-8111-111111111111",
  roleBrain: "33333333-3333-4333-8333-333333333333",
};
const band = {
  levelMax: "lead",
  levelMin: "senior",
  yearsMax: 12,
  yearsMin: 6,
};

/** The inputs document the door answers with, as the driver hands it over. */
function document(overrides: Record<string, unknown> = {}) {
  return {
    clientStage: {
      fundingTotalUsd: 40000000,
      growthBasisPoints: 18000,
      headcount: 120,
      latestRound: "series_b",
      lockVersion: 3,
    },
    companyBrain: {
      items: [
        { ordinal: 0, section: "what_they_do", text: "Builds observability" },
        {
          ordinal: 0,
          section: "customers_and_business_model",
          text: "Sells to engineering leaders",
        },
      ],
      versionId: ids.companyBrain,
    },
    role: { companyId: ids.company, id: ids.role, title: "Head of Sales" },
    roleBrain: {
      items: [
        {
          ordinal: 1,
          section: "must_have",
          sourceKey: "must_have:1",
          text: "Closed enterprise deals",
        },
        {
          ordinal: 0,
          section: "nice_to_have",
          sourceKey: "nice:1",
          text: "Speaks German",
        },
        {
          ordinal: 0,
          section: "target_company",
          sourceKey: "target:1",
          text: "Aurora Pay",
        },
      ],
      seniorityBand: band,
      state: "approved",
      versionId: ids.roleBrain,
    },
    ...overrides,
  };
}

const inputsRow = (json: unknown, outcome = "loaded") => [
  { inputsJson: json, outcome },
];

function repository(rows: unknown) {
  const execute = vi
    .fn<AutonomousSourcingBriefQueryExecutor>()
    .mockResolvedValue(rows);
  return {
    execute,
    port: createAutonomousSourcingBriefRepository(
      execute,
      () => new Error("database unavailable"),
    ),
  };
}

function build(inputs: AutonomousSourcingBriefInputs) {
  const built = buildAutonomousSourcingBrief(inputs, {
    mentionsProtectedAttribute: () => false,
  });
  if (built.outcome !== "ready") throw new Error("expected a ready brief");
  return built;
}

async function saveCommand(
  overrides: Partial<SaveAutonomousSourcingBriefSnapshotCommand> = {},
): Promise<SaveAutonomousSourcingBriefSnapshotCommand> {
  const parsed = repository(inputsRow(document()));
  const loaded = await parsed.port.loadAutonomousSourcingBriefInputs(ids.role);
  if (loaded.outcome !== "loaded") throw new Error("expected inputs");
  const built = build(loaded.inputs);
  return {
    brief: built.brief,
    fingerprint: await autonomousSourcingBriefFingerprint(built.brief),
    roleId: ids.role,
    screening: built.screening,
    source: built.source,
    ...overrides,
  };
}

const saveRow = (overrides: Record<string, unknown> = {}) => ({
  briefId: ids.brief,
  fingerprint: "f".repeat(64),
  outcome: "saved",
  wasCreated: true,
  ...overrides,
});

describe("the brief repository, inputs door", () => {
  it("reads a ready Role into neutral inputs and asks the door for the Role only", async () => {
    const { execute, port } = repository(inputsRow(document()));
    const result = await port.loadAutonomousSourcingBriefInputs(
      ids.role.toUpperCase(),
    );
    expect(result).toEqual({ inputs: document(), outcome: "loaded" });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0]?.[0].join("?")).toContain(
      "private.load_autonomous_sourcing_brief_inputs(?::pg_catalog.uuid)",
    );
    expect(execute.mock.calls[0]?.slice(1)).toEqual([ids.role]);
  });

  it.each([
    [
      "no approved Role Brain",
      {
        roleBrain: {
          items: [],
          seniorityBand: null,
          state: "not_approved",
          versionId: null,
        },
      },
      ["role_brain_not_approved"],
    ],
    [
      "no Role Brain at all",
      {
        roleBrain: {
          items: [],
          seniorityBand: null,
          state: "missing",
          versionId: null,
        },
      },
      ["role_brain_not_approved"],
    ],
    ["no Company Brain", { companyBrain: null }, ["company_brain_missing"]],
    [
      "no band",
      {
        roleBrain: { ...document().roleBrain, seniorityBand: null },
      },
      ["seniority_band_missing"],
    ],
    ["no client stage", { clientStage: null }, ["client_stage_unknown"]],
  ])(
    "reads a Role with %s and the builder names it",
    async (_name, overrides, missing) => {
      const { port } = repository(inputsRow(document(overrides)));
      const result = await port.loadAutonomousSourcingBriefInputs(ids.role);
      if (result.outcome !== "loaded") throw new Error("expected inputs");
      expect(
        buildAutonomousSourcingBrief(result.inputs, {
          mentionsProtectedAttribute: () => false,
        }),
      ).toEqual({ missing, outcome: "not_ready" });
    },
  );

  it("passes protected items through untouched, because the builder drops them", async () => {
    const withProtected = document({
      roleBrain: {
        ...document().roleBrain,
        items: [
          {
            ordinal: 0,
            section: "must_have",
            sourceKey: "must_have:p",
            text: "Wants a young person",
          },
        ],
      },
    });
    const { port } = repository(inputsRow(withProtected));
    const result = await port.loadAutonomousSourcingBriefInputs(ids.role);
    if (result.outcome !== "loaded") throw new Error("expected inputs");
    expect(result.inputs.roleBrain.items.map((item) => item.text)).toEqual([
      "Wants a young person",
    ]);
  });

  it("answers role_not_found with no inputs", async () => {
    const { port } = repository(inputsRow(null, "role_not_found"));
    expect(await port.loadAutonomousSourcingBriefInputs(ids.role)).toEqual({
      outcome: "role_not_found",
    });
  });

  it("refuses an identifier that is not a UUID before any query", async () => {
    const { execute, port } = repository(inputsRow(document()));
    await expect(
      port.loadAutonomousSourcingBriefInputs("not-a-uuid"),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["an unknown outcome", inputsRow(document(), "pending")],
    ["invalid_request", inputsRow(null, "invalid_request")],
    ["role_not_found with a document", inputsRow(document(), "role_not_found")],
    ["no row", []],
    ["two rows", [...inputsRow(document()), ...inputsRow(document())]],
    ["a row with an extra key", [{ ...inputsRow(document())[0], extra: 1 }]],
    ["loaded with no document", inputsRow(null)],
    [
      "a document for another Role",
      inputsRow(
        document({
          role: { companyId: ids.company, id: ids.other, title: "x" },
        }),
      ),
    ],
    ["a document with an extra key", inputsRow({ ...document(), extra: 1 })],
    [
      "a role with an extra key",
      inputsRow(
        document({
          role: { companyId: ids.company, extra: 1, id: ids.role, title: "x" },
        }),
      ),
    ],
    [
      "a blank title",
      inputsRow(
        document({ role: { companyId: ids.company, id: ids.role, title: "" } }),
      ),
    ],
    [
      "a state outside the three",
      inputsRow(
        document({ roleBrain: { ...document().roleBrain, state: "draft" } }),
      ),
    ],
    [
      "an approved version with no id",
      inputsRow(
        document({ roleBrain: { ...document().roleBrain, versionId: null } }),
      ),
    ],
    [
      "a not_approved version with an id",
      inputsRow(
        document({
          roleBrain: {
            items: [],
            seniorityBand: null,
            state: "not_approved",
            versionId: ids.roleBrain,
          },
        }),
      ),
    ],
    [
      "a not_approved version with items",
      inputsRow(
        document({
          roleBrain: {
            ...document().roleBrain,
            state: "not_approved",
            versionId: null,
            seniorityBand: null,
          },
        }),
      ),
    ],
    [
      "a band that is not valid",
      inputsRow(
        document({
          roleBrain: {
            ...document().roleBrain,
            seniorityBand: { ...band, yearsMax: 1 },
          },
        }),
      ),
    ],
    [
      "a section outside the seven",
      inputsRow(
        document({
          roleBrain: {
            ...document().roleBrain,
            items: [
              { ordinal: 0, section: "salary_band", sourceKey: "k", text: "x" },
            ],
          },
        }),
      ),
    ],
    [
      "an item with no source key",
      inputsRow(
        document({
          roleBrain: {
            ...document().roleBrain,
            items: [
              { ordinal: 0, section: "must_have", sourceKey: "", text: "x" },
            ],
          },
        }),
      ),
    ],
    [
      "an item with a numeric text",
      inputsRow(
        document({
          roleBrain: {
            ...document().roleBrain,
            items: [
              { ordinal: 0, section: "must_have", sourceKey: "k", text: 5 },
            ],
          },
        }),
      ),
    ],
    [
      "a negative ordinal",
      inputsRow(
        document({
          roleBrain: {
            ...document().roleBrain,
            items: [
              { ordinal: -1, section: "must_have", sourceKey: "k", text: "x" },
            ],
          },
        }),
      ),
    ],
    [
      "more items than the door returns",
      inputsRow(
        document({
          roleBrain: {
            ...document().roleBrain,
            items: Array.from({ length: 351 }, (_, n) => ({
              ordinal: n,
              section: "must_have",
              sourceKey: `k${n}`,
              text: "x",
            })),
          },
        }),
      ),
    ],
    [
      "a company section outside the four",
      inputsRow(
        document({
          companyBrain: {
            items: [{ ordinal: 0, section: "competitor", text: "x" }],
            versionId: ids.companyBrain,
          },
        }),
      ),
    ],
    [
      "a company item with a source key",
      inputsRow(
        document({
          companyBrain: {
            items: [
              {
                ordinal: 0,
                section: "what_they_do",
                sourceKey: "k",
                text: "x",
              },
            ],
            versionId: ids.companyBrain,
          },
        }),
      ),
    ],
    [
      "a Company Brain version that is not a UUID",
      inputsRow(document({ companyBrain: { items: [], versionId: "nope" } })),
    ],
    [
      "more company items than the door returns",
      inputsRow(
        document({
          companyBrain: {
            items: Array.from({ length: 81 }, (_, n) => ({
              ordinal: n,
              section: "what_they_do",
              text: "x",
            })),
            versionId: ids.companyBrain,
          },
        }),
      ),
    ],
    [
      "a stage with a lock version of 0",
      inputsRow(
        document({
          clientStage: {
            fundingTotalUsd: null,
            growthBasisPoints: null,
            headcount: 1,
            latestRound: null,
            lockVersion: 0,
          },
        }),
      ),
    ],
    [
      "a stage with a negative headcount",
      inputsRow(
        document({
          clientStage: {
            fundingTotalUsd: null,
            growthBasisPoints: null,
            headcount: -1,
            latestRound: null,
            lockVersion: 1,
          },
        }),
      ),
    ],
    [
      "a stage with an extra key",
      inputsRow(
        document({
          clientStage: {
            extra: 1,
            fundingTotalUsd: null,
            growthBasisPoints: null,
            headcount: 1,
            latestRound: null,
            lockVersion: 1,
          },
        }),
      ),
    ],
  ])("throws the adapter's error for %s", async (_name, rows) => {
    const { port } = repository(rows);
    await expect(
      port.loadAutonomousSourcingBriefInputs(ids.role),
    ).rejects.toThrow("database unavailable");
  });

  it("wraps a driver failure", async () => {
    const execute = vi
      .fn<AutonomousSourcingBriefQueryExecutor>()
      .mockRejectedValue(new Error("connection reset with secret"));
    const port = createAutonomousSourcingBriefRepository(
      execute,
      () => new Error("database unavailable"),
    );
    await expect(
      port.loadAutonomousSourcingBriefInputs(ids.role),
    ).rejects.toThrow("database unavailable");
  });
});

describe("the brief repository, save door", () => {
  it("passes the brief, its fingerprint, its source pointers and its counts to the door", async () => {
    const command = await saveCommand();
    const { execute, port } = repository([
      saveRow({ fingerprint: command.fingerprint }),
    ]);
    const result = await port.saveAutonomousSourcingBriefSnapshot(command);
    expect(result).toEqual({
      briefId: ids.brief,
      fingerprint: command.fingerprint,
      outcome: "saved",
    });
    const call = execute.mock.calls[0];
    expect(call?.[0].join("?")).toContain(
      "private.save_autonomous_sourcing_brief(",
    );
    expect(call?.slice(1)).toEqual([
      ids.role,
      "role_brain",
      ids.roleBrain,
      ids.companyBrain,
      BigInt(3),
      JSON.stringify(command.brief),
      command.fingerprint,
      0,
      0,
      0,
    ]);
  });

  it("passes the screening counts", async () => {
    const command = await saveCommand({
      screening: {
        careerStagePhrasesReplaced: 2,
        itemsOverLimit: 1,
        protectedItemsDropped: 3,
      },
    });
    const { execute, port } = repository([
      saveRow({ fingerprint: command.fingerprint }),
    ]);
    await port.saveAutonomousSourcingBriefSnapshot(command);
    expect(execute.mock.calls[0]?.slice(8)).toEqual([3, 2, 1]);
  });

  it("answers existing for a row that was there", async () => {
    const command = await saveCommand();
    const { port } = repository([
      saveRow({
        fingerprint: command.fingerprint,
        outcome: "existing",
        wasCreated: false,
      }),
    ]);
    expect(await port.saveAutonomousSourcingBriefSnapshot(command)).toEqual({
      briefId: ids.brief,
      fingerprint: command.fingerprint,
      outcome: "existing",
    });
  });

  it.each([
    "sources_changed",
    "role_not_found",
    "fingerprint_conflict",
    "invalid_request",
  ] as const)("answers %s with nothing else", async (outcome) => {
    const command = await saveCommand();
    const { port } = repository([
      { briefId: null, fingerprint: null, outcome, wasCreated: null },
    ]);
    expect(await port.saveAutonomousSourcingBriefSnapshot(command)).toEqual({
      outcome,
    });
  });

  it.each([
    ["an unknown outcome", { outcome: "pending" }],
    ["saved that says it was not created", { wasCreated: false }],
    ["existing that says it was created", { outcome: "existing" }],
    ["a fingerprint that is not the one sent", { fingerprint: "e".repeat(64) }],
    ["a brief id that is not a UUID", { briefId: "nope" }],
    ["a refusal that carries an id", { outcome: "sources_changed" }],
  ])("throws the adapter's error for %s", async (_name, overrides) => {
    const command = await saveCommand();
    const { port } = repository([
      saveRow({ fingerprint: command.fingerprint, ...overrides }),
    ]);
    await expect(
      port.saveAutonomousSourcingBriefSnapshot(command),
    ).rejects.toThrow("database unavailable");
  });

  it.each([
    ["a role id that is not a UUID", { roleId: "nope" }],
    [
      "a fingerprint that is not the hash of the brief",
      { fingerprint: "a".repeat(64) },
    ],
    ["a fingerprint that is not hex", { fingerprint: "Z".repeat(64) }],
    [
      "a brief that is not valid",
      { brief: { schemaVersion: 1 } as unknown as AutonomousSourcingBrief },
    ],
  ])("refuses %s before any query", async (_name, overrides) => {
    const command = await saveCommand(overrides);
    const { execute, port } = repository([saveRow()]);
    await expect(
      port.saveAutonomousSourcingBriefSnapshot(command),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    [
      "a source version that is not a UUID",
      (source: SaveAutonomousSourcingBriefSnapshotCommand["source"]) => ({
        ...source,
        roleBrainVersionId: "nope",
      }),
    ],
    [
      "a source kind outside the list",
      (source: SaveAutonomousSourcingBriefSnapshotCommand["source"]) => ({
        ...source,
        kind: "context_brain" as never,
      }),
    ],
    [
      "a stage lock version below 1",
      (source: SaveAutonomousSourcingBriefSnapshotCommand["source"]) => ({
        ...source,
        clientStageLockVersion: 0,
      }),
    ],
  ])("refuses %s before any query", async (_name, change) => {
    const base = await saveCommand();
    const command = { ...base, source: change(base.source) };
    const { execute, port } = repository([saveRow()]);
    await expect(
      port.saveAutonomousSourcingBriefSnapshot(command),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([-1, 32768, 1.5])(
    "refuses a screening count of %s before any query",
    async (count) => {
      const base = await saveCommand();
      const command = {
        ...base,
        screening: { ...base.screening, protectedItemsDropped: count },
      };
      const { execute, port } = repository([saveRow()]);
      await expect(
        port.saveAutonomousSourcingBriefSnapshot(command),
      ).rejects.toThrow("database unavailable");
      expect(execute).not.toHaveBeenCalled();
    },
  );
});

describe("the brief repository, read door", () => {
  async function readRow(overrides: Record<string, unknown> = {}) {
    const command = await saveCommand();
    return {
      command,
      row: {
        briefJson: command.brief,
        createdAt: new Date("2026-11-29T05:00:00.000Z"),
        fingerprint: command.fingerprint,
        outcome: "loaded",
        sourceJson: {
          clientStageLockVersion: 3,
          companyBrainVersionId: ids.companyBrain,
          kind: "role_brain",
          roleBrainVersionId: ids.roleBrain,
        },
        ...overrides,
      },
    };
  }

  it("reads a saved brief with its fingerprint, its source pointers and its time", async () => {
    const { command, row } = await readRow();
    const { execute, port } = repository([row]);
    const result = await port.readAutonomousSourcingBriefSnapshot({
      briefId: ids.brief,
      roleId: ids.role,
    });
    expect(result).toEqual({
      brief: command.brief,
      briefId: ids.brief,
      createdAt: new Date("2026-11-29T05:00:00.000Z"),
      fingerprint: command.fingerprint,
      outcome: "loaded",
      roleId: ids.role,
      source: command.source,
    });
    expect(execute.mock.calls[0]?.slice(1)).toEqual([ids.role, ids.brief]);
  });

  it("answers not_found with nothing else", async () => {
    const { port } = repository([
      {
        briefJson: null,
        createdAt: null,
        fingerprint: null,
        outcome: "not_found",
        sourceJson: null,
      },
    ]);
    expect(
      await port.readAutonomousSourcingBriefSnapshot({
        briefId: ids.brief,
        roleId: ids.role,
      }),
    ).toEqual({ outcome: "not_found" });
  });

  it("refuses an identifier that is not a UUID before any query", async () => {
    const { execute, port } = repository([]);
    await expect(
      port.readAutonomousSourcingBriefSnapshot({
        briefId: "nope",
        roleId: ids.role,
      }),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["an unknown outcome", { outcome: "pending" }],
    ["invalid_request", { outcome: "invalid_request" }],
    ["a not_found with a brief", { outcome: "not_found" }],
    ["a brief that is not valid", { briefJson: { schemaVersion: 1 } }],
    [
      "a fingerprint that is not the hash of the brief",
      { fingerprint: "a".repeat(64) },
    ],
    ["a fingerprint that is not hex", { fingerprint: "nope" }],
    ["a created time that is not a date", { createdAt: "2026-11-29" }],
    [
      "a source with an extra key",
      {
        sourceJson: {
          clientStageLockVersion: 3,
          companyBrainVersionId: ids.companyBrain,
          extra: 1,
          kind: "role_brain",
          roleBrainVersionId: ids.roleBrain,
        },
      },
    ],
    [
      "a source kind outside the list",
      {
        sourceJson: {
          clientStageLockVersion: 3,
          companyBrainVersionId: ids.companyBrain,
          kind: "context_brain",
          roleBrainVersionId: ids.roleBrain,
        },
      },
    ],
    [
      "a source lock version of 0",
      {
        sourceJson: {
          clientStageLockVersion: 0,
          companyBrainVersionId: ids.companyBrain,
          kind: "role_brain",
          roleBrainVersionId: ids.roleBrain,
        },
      },
    ],
  ])("throws the adapter's error for %s", async (_name, overrides) => {
    const { row } = await readRow(overrides);
    const { port } = repository([row]);
    await expect(
      port.readAutonomousSourcingBriefSnapshot({
        briefId: ids.brief,
        roleId: ids.role,
      }),
    ).rejects.toThrow("database unavailable");
  });

  it("refuses a brief of another Role", async () => {
    const { row } = await readRow();
    const { port } = repository([row]);
    await expect(
      port.readAutonomousSourcingBriefSnapshot({
        briefId: ids.brief,
        roleId: ids.other,
      }),
    ).rejects.toThrow("database unavailable");
  });
});

describe("the brief repository in the database client", () => {
  beforeEach(() => {
    prisma.query.mockReset();
    prisma.disconnect.mockClear();
  });

  it("is a worker door: the web runtime and a closed client are refused before the database", async () => {
    const command = await saveCommand();
    const web = createDatabase("postgresql://web.invalid/db", {
      runtime: "web",
    });
    await expect(
      web.loadAutonomousSourcingBriefInputs(ids.role),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.saveAutonomousSourcingBriefSnapshot(command),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.readAutonomousSourcingBriefSnapshot({
        briefId: ids.brief,
        roleId: ids.role,
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    expect(prisma.query).not.toHaveBeenCalled();
    await web.close();

    const worker = createDatabase("postgresql://worker.invalid/db", {
      runtime: "worker",
    });
    prisma.query.mockResolvedValue(inputsRow(document()));
    await expect(
      worker.loadAutonomousSourcingBriefInputs(ids.role),
    ).resolves.toMatchObject({ outcome: "loaded" });
    prisma.query.mockResolvedValue([
      saveRow({ fingerprint: command.fingerprint }),
    ]);
    await expect(
      worker.saveAutonomousSourcingBriefSnapshot(command),
    ).resolves.toMatchObject({ outcome: "saved" });
    await worker.close();
    await expect(
      worker.loadAutonomousSourcingBriefInputs(ids.role),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      worker.saveAutonomousSourcingBriefSnapshot(command),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      worker.readAutonomousSourcingBriefSnapshot({
        briefId: ids.brief,
        roleId: ids.role,
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
  });
});
