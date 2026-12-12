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

import type {
  WriteTenureBaselineElement,
  WriteTenureBaselinesCommand,
} from "@provena/application";

import { createDatabase, RuntimeDatabaseError } from "../../src/client.ts";
import {
  createTenureBaselineRepository,
  type TenureBaselineQueryExecutor,
} from "../../src/talent-intelligence/index.ts";

const ids = {
  a: "a1b2c3d4-1111-4111-8111-1111111111aa",
  b: "b2c3d4e5-2222-4222-8222-2222222222bb",
};
const fingerprint = "0123456789abcdef0123456789abcdef";

function repository(rows: unknown) {
  const execute = vi.fn<TenureBaselineQueryExecutor>().mockResolvedValue(rows);
  return {
    execute,
    port: createTenureBaselineRepository(
      execute,
      () => new Error("database unavailable"),
    ),
  };
}

const claimCommand = {
  excludedKeys: ["company:x:sales"],
  figuresAsOf: "2026-11-01",
  limit: 500,
  ruleVersion: 1,
} as const;

const runSettings = {
  minCompanyStints: 10,
  minSizeBandStints: 30,
  maxAgeYears: 6,
};

const companyGroup = (overrides: Record<string, unknown> = {}) => ({
  key: `company:${ids.a}:engineering`,
  level: "company",
  marketCompanyId: ids.a,
  sizeBand: null,
  functionKey: "engineering",
  reason: "missing",
  fingerprint,
  histogram: [
    [6, 1],
    [12, 3],
  ],
  ...overrides,
});
const bandGroup = (overrides: Record<string, unknown> = {}) => ({
  key: "size_band:51_to_200:sales",
  level: "size_band",
  marketCompanyId: null,
  sizeBand: "51_to_200",
  functionKey: "sales",
  reason: "inputs_changed",
  fingerprint,
  histogram: [[9, 40]],
  ...overrides,
});
const emptyGroup = () =>
  companyGroup({
    key: `company:${ids.b}:design`,
    marketCompanyId: ids.b,
    functionKey: "design",
    reason: "empty",
    fingerprint: null,
    histogram: null,
  });

const claimRow = (
  groupsJson: unknown,
  overrides: Record<string, unknown> = {},
) => [
  {
    outcome: "claimed",
    policyVersion: 3,
    settingsJson: runSettings,
    cutoffMonth: "2020-11-01",
    groupsJson,
    ...overrides,
  },
];

describe("claiming the tenure baseline groups that are due", () => {
  it("calls the door with the month, rule, limit and excluded keys, every operand cast", async () => {
    const { execute, port } = repository(claimRow([companyGroup()]));
    await port.claimTenureBaselineGroups(claimCommand);
    const text = execute.mock.calls[0]![0].join("?");
    expect(text).toContain("from private.claim_tenure_baseline_groups(");
    expect(text).toContain("?::pg_catalog.date");
    expect(text).toContain("?::pg_catalog.int4");
    expect(text).toContain("?::pg_catalog.text[]");
    expect(text).toContain("pg_catalog.to_char(claimed.cutoff_month");
    expect(execute.mock.calls[0]!.slice(1)).toEqual([
      "2026-11-01",
      1,
      500,
      ["company:x:sales"],
    ]);
  });

  it("reads each group with its histogram, a company or a band, and an empty one without a histogram", async () => {
    const { port } = repository(
      claimRow([companyGroup(), bandGroup(), emptyGroup()]),
    );
    await expect(port.claimTenureBaselineGroups(claimCommand)).resolves.toEqual(
      {
        cutoffMonth: "2020-11-01",
        groups: [
          {
            functionKey: "engineering",
            key: `company:${ids.a}:engineering`,
            level: "company",
            marketCompanyId: ids.a,
            sizeBand: null,
            reason: "missing",
            fingerprint,
            histogram: [
              [6, 1],
              [12, 3],
            ],
          },
          {
            functionKey: "sales",
            key: "size_band:51_to_200:sales",
            level: "size_band",
            marketCompanyId: null,
            sizeBand: "51_to_200",
            reason: "inputs_changed",
            fingerprint,
            histogram: [[9, 40]],
          },
          {
            functionKey: "design",
            key: `company:${ids.b}:design`,
            level: "company",
            marketCompanyId: ids.b,
            sizeBand: null,
            reason: "empty",
            fingerprint: null,
            histogram: null,
          },
        ],
        outcome: "claimed",
        policyVersion: 3,
        settings: runSettings,
      },
    );
  });

  it("reads an empty claim with its policy, settings and cut-off", async () => {
    const { port } = repository(claimRow([], { outcome: "empty" }));
    await expect(port.claimTenureBaselineGroups(claimCommand)).resolves.toEqual(
      {
        cutoffMonth: "2020-11-01",
        groups: [],
        outcome: "empty",
        policyVersion: 3,
        settings: runSettings,
      },
    );
  });

  it("reads invalid_request, which carries nothing else", async () => {
    const { port } = repository([
      {
        outcome: "invalid_request",
        policyVersion: null,
        settingsJson: null,
        cutoffMonth: null,
        groupsJson: null,
      },
    ]);
    await expect(port.claimTenureBaselineGroups(claimCommand)).resolves.toEqual(
      { outcome: "invalid_request" },
    );
  });

  it.each([
    ["an unknown outcome", claimRow([companyGroup()], { outcome: "maybe" })],
    ["an extra row key", [{ ...claimRow([companyGroup()])[0], extra: 1 }]],
    [
      "two rows",
      [...claimRow([companyGroup()]), ...claimRow([companyGroup()])],
    ],
    [
      "an invalid_request that carries a policy",
      [
        {
          outcome: "invalid_request",
          policyVersion: 1,
          settingsJson: null,
          cutoffMonth: null,
          groupsJson: null,
        },
      ],
    ],
    ["a policy version of 0", claimRow([companyGroup()], { policyVersion: 0 })],
    [
      "a setting outside its limits",
      claimRow([companyGroup()], {
        settingsJson: { ...runSettings, minCompanyStints: 9 },
      }),
    ],
    [
      "a missing setting",
      claimRow([companyGroup()], {
        settingsJson: { minCompanyStints: 10, minSizeBandStints: 30 },
      }),
    ],
    [
      "an extra setting",
      claimRow([companyGroup()], {
        settingsJson: { ...runSettings, typicalFromPercent: 75 },
      }),
    ],
    [
      "a cut-off that is not a month start",
      claimRow([companyGroup()], { cutoffMonth: "2020-11-02" }),
    ],
    [
      "a cut-off that is not a day",
      claimRow([companyGroup()], { cutoffMonth: "2020-13-01" }),
    ],
    ["claimed with no group", claimRow([])],
    ["empty with a group", claimRow([companyGroup()], { outcome: "empty" })],
    ["groups that are not an array", claimRow({})],
    [
      "a group key not in the vocabulary",
      claimRow([companyGroup({ extra: 1 })]),
    ],
    [
      "a missing group key",
      claimRow([{ ...companyGroup(), histogram: undefined }]),
    ],
    ["an unknown level", claimRow([companyGroup({ level: "team" })])],
    ["an unknown team", claimRow([companyGroup({ functionKey: "data" })])],
    ["the team other", claimRow([companyGroup({ functionKey: "other" })])],
    [
      "a company group with a band",
      claimRow([companyGroup({ sizeBand: "51_to_200" })]),
    ],
    [
      "a band group with a company",
      claimRow([bandGroup({ marketCompanyId: ids.a })]),
    ],
    ["an unknown band", claimRow([bandGroup({ sizeBand: "huge" })])],
    [
      "a key that is not the one its parts compose",
      claimRow([companyGroup({ key: `company:${ids.a}:sales` })]),
    ],
    [
      "a company id that is not canonical",
      claimRow([
        companyGroup({
          marketCompanyId: ids.a.toUpperCase(),
          key: `company:${ids.a.toUpperCase()}:engineering`,
        }),
      ]),
    ],
    ["an unknown reason", claimRow([companyGroup({ reason: "because" })])],
    [
      "an empty group with a histogram",
      claimRow([emptyGroupWith({ histogram: [[6, 1]] })]),
    ],
    [
      "an empty group with a fingerprint",
      claimRow([emptyGroupWith({ fingerprint })]),
    ],
    [
      "a group with no fingerprint",
      claimRow([companyGroup({ fingerprint: null })]),
    ],
    [
      "a fingerprint that is not 32 hex digits",
      claimRow([companyGroup({ fingerprint: "ABC" })]),
    ],
    [
      "a group with no histogram",
      claimRow([companyGroup({ histogram: null })]),
    ],
    ["an empty histogram", claimRow([companyGroup({ histogram: [] })])],
    [
      "an unsorted histogram",
      claimRow([
        companyGroup({
          histogram: [
            [12, 1],
            [6, 1],
          ],
        }),
      ]),
    ],
    [
      "a repeated month",
      claimRow([
        companyGroup({
          histogram: [
            [6, 1],
            [6, 1],
          ],
        }),
      ]),
    ],
    ["a month of 0", claimRow([companyGroup({ histogram: [[0, 1]] })])],
    [
      "a month above 1200",
      claimRow([companyGroup({ histogram: [[1201, 1]] })]),
    ],
    ["a count of 0", claimRow([companyGroup({ histogram: [[6, 0]] })])],
    [
      "a total above ten million",
      claimRow([
        companyGroup({
          histogram: [
            [6, 6_000_000],
            [7, 6_000_000],
          ],
        }),
      ]),
    ],
    ["a pair of three", claimRow([companyGroup({ histogram: [[6, 1, 1]] })])],
    ["a repeated group", claimRow([companyGroup(), companyGroup()])],
    [
      "a group that was excluded",
      claimRow([
        companyGroup({
          key: "company:x:sales",
        }),
      ]),
    ],
    [
      "more groups than the limit",
      claimRow(
        Array.from({ length: 501 }, (_, index) =>
          companyGroup({
            key: `company:${ids.a}:engineering`,
            marketCompanyId: ids.a,
            functionKey: "engineering",
            reason: String(index),
          }),
        ),
      ),
    ],
  ])("refuses %s", async (_name, rows) => {
    const { port } = repository(rows);
    await expect(port.claimTenureBaselineGroups(claimCommand)).rejects.toThrow(
      "database unavailable",
    );
  });

  it.each([
    ["a limit of 0", { ...claimCommand, limit: 0 }],
    ["a limit of 501", { ...claimCommand, limit: 501 }],
    ["a rule version of 0", { ...claimCommand, ruleVersion: 0 }],
    ["a rule version of 32768", { ...claimCommand, ruleVersion: 32768 }],
    [
      "a month that is not a month start",
      { ...claimCommand, figuresAsOf: "2026-11-02" },
    ],
    [
      "a month that is not a day",
      { ...claimCommand, figuresAsOf: "2026-02-31" },
    ],
    [
      "5001 excluded keys",
      {
        ...claimCommand,
        excludedKeys: Array.from({ length: 5001 }, () => "k"),
      },
    ],
    [
      "an excluded key that is not text",
      { ...claimCommand, excludedKeys: [1] },
    ],
  ] as const)("refuses %s before any query", async (_name, command) => {
    const { execute, port } = repository(claimRow([companyGroup()]));
    await expect(
      port.claimTenureBaselineGroups(command as unknown as typeof claimCommand),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });

  it("accepts 5000 excluded keys and the most groups", async () => {
    // Distinct keys need distinct companies.
    const distinct = Array.from({ length: 500 }, (_, index) => {
      const id = `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`;
      return companyGroup({
        key: `company:${id}:engineering`,
        marketCompanyId: id,
      });
    });
    const { port } = repository(claimRow(distinct));
    await expect(
      port.claimTenureBaselineGroups({
        ...claimCommand,
        excludedKeys: Array.from({ length: 5000 }, (_, index) => `k${index}`),
      }),
    ).resolves.toMatchObject({ outcome: "claimed" });
  });
});

function emptyGroupWith(overrides: Record<string, unknown>) {
  return { ...emptyGroup(), ...overrides };
}

const element = (
  overrides: Partial<WriteTenureBaselineElement> = {},
): WriteTenureBaselineElement => ({
  action: "upsert",
  fingerprint,
  functionKey: "engineering",
  key: `company:${ids.a}:engineering`,
  level: "company",
  marketCompanyId: ids.a,
  medianMonths: 13,
  sizeBand: null,
  status: "usable",
  stintCount: 12,
  ...overrides,
});
const bandElement = (
  overrides: Partial<WriteTenureBaselineElement> = {},
): WriteTenureBaselineElement =>
  element({
    functionKey: "sales",
    key: "size_band:51_to_200:sales",
    level: "size_band",
    marketCompanyId: null,
    medianMonths: null,
    sizeBand: "51_to_200",
    status: "insufficient",
    stintCount: 4,
    ...overrides,
  });
const deleteElement = (): WriteTenureBaselineElement =>
  element({
    action: "delete",
    fingerprint: null,
    functionKey: "design",
    key: `company:${ids.b}:design`,
    marketCompanyId: ids.b,
    medianMonths: null,
    status: null,
    stintCount: null,
  });

const writeCommand = (
  baselines: readonly WriteTenureBaselineElement[],
): WriteTenureBaselinesCommand => ({
  baselines,
  policyVersion: 3,
  ruleVersion: 1,
});
const writeRow = (overrides: Record<string, unknown> = {}) => [
  {
    outcome: "written",
    written: 2,
    deleted: 1,
    skippedJson: [],
    ...overrides,
  },
];

describe("writing tenure baselines", () => {
  it("sends the rule, the policy and the elements as one document with exactly the door's keys", async () => {
    const { execute, port } = repository(writeRow());
    await port.writeTenureBaselines(
      writeCommand([element(), bandElement(), deleteElement()]),
    );
    const text = execute.mock.calls[0]![0].join("?");
    expect(text).toContain("from private.write_tenure_baselines(");
    expect(text).toContain("?::pg_catalog.int4");
    expect(text).toContain("?::pg_catalog.jsonb");
    const call = execute.mock.calls[0]!;
    expect(call[1]).toBe(1);
    expect(call[2]).toBe(3);
    expect(JSON.parse(call[3] as string)).toEqual([
      {
        key: `company:${ids.a}:engineering`,
        level: "company",
        marketCompanyId: ids.a,
        sizeBand: null,
        functionKey: "engineering",
        action: "upsert",
        status: "usable",
        medianMonths: 13,
        stintCount: 12,
        fingerprint,
      },
      {
        key: "size_band:51_to_200:sales",
        level: "size_band",
        marketCompanyId: null,
        sizeBand: "51_to_200",
        functionKey: "sales",
        action: "upsert",
        status: "insufficient",
        medianMonths: null,
        stintCount: 4,
        fingerprint,
      },
      {
        key: `company:${ids.b}:design`,
        level: "company",
        marketCompanyId: ids.b,
        sizeBand: null,
        functionKey: "design",
        action: "delete",
        status: null,
        medianMonths: null,
        stintCount: null,
        fingerprint: null,
      },
    ]);
  });

  it("sends company ids in lowercase", async () => {
    const { execute, port } = repository(writeRow({ written: 1, deleted: 0 }));
    await port.writeTenureBaselines(
      writeCommand([
        element({
          key: `company:${ids.a}:engineering`,
          marketCompanyId: ids.a.toUpperCase(),
        }),
      ]),
    );
    expect(
      JSON.parse(execute.mock.calls[0]![3] as string)[0].marketCompanyId,
    ).toBe(ids.a);
  });

  it("reads what was written, deleted and skipped", async () => {
    const { port } = repository(
      writeRow({
        written: 1,
        deleted: 0,
        skippedJson: [
          { key: `company:${ids.a}:engineering`, reason: "older_rule" },
          { key: `company:${ids.b}:design`, reason: "company_missing" },
        ],
      }),
    );
    await expect(
      port.writeTenureBaselines(
        writeCommand([element(), deleteElement(), bandElement()]),
      ),
    ).resolves.toEqual({
      deleted: 0,
      outcome: "written",
      skipped: [
        { key: `company:${ids.a}:engineering`, reason: "older_rule" },
        { key: `company:${ids.b}:design`, reason: "company_missing" },
      ],
      written: 1,
    });
  });

  it.each(["policy_changed", "invalid_request"] as const)(
    "reads %s, which carries nothing else",
    async (outcome) => {
      const { port } = repository([
        { outcome, written: null, deleted: null, skippedJson: null },
      ]);
      await expect(
        port.writeTenureBaselines(writeCommand([element()])),
      ).resolves.toEqual({ outcome });
    },
  );

  it.each([
    ["an unknown outcome", writeRow({ outcome: "done" })],
    [
      "a policy_changed that carries counts",
      [
        {
          outcome: "policy_changed",
          written: 1,
          deleted: null,
          skippedJson: null,
        },
      ],
    ],
    ["an extra key", [{ ...writeRow()[0], extra: 1 }]],
    ["a negative count", writeRow({ written: -1 })],
    ["more written than sent", writeRow({ written: 5, deleted: 0 })],
    [
      "written and deleted beyond what was sent",
      writeRow({ written: 1, deleted: 1 }),
    ],
    ["skipped that is not an array", writeRow({ skippedJson: {} })],
    [
      "a skipped key that was not sent",
      writeRow({
        written: 0,
        deleted: 0,
        skippedJson: [{ key: "company:x:sales", reason: "older_rule" }],
      }),
    ],
    [
      "an unknown skip reason",
      writeRow({
        written: 0,
        deleted: 0,
        skippedJson: [{ key: `company:${ids.a}:engineering`, reason: "meh" }],
      }),
    ],
    [
      "a skipped item with an extra key",
      writeRow({
        written: 0,
        deleted: 0,
        skippedJson: [
          { key: `company:${ids.a}:engineering`, reason: "older_rule", x: 1 },
        ],
      }),
    ],
    [
      "a key skipped twice",
      writeRow({
        written: 0,
        deleted: 0,
        skippedJson: [
          { key: `company:${ids.a}:engineering`, reason: "older_rule" },
          { key: `company:${ids.a}:engineering`, reason: "older_rule" },
        ],
      }),
    ],
  ])("refuses %s", async (_name, rows) => {
    const { port } = repository(rows);
    await expect(
      port.writeTenureBaselines(writeCommand([element()])),
    ).rejects.toThrow("database unavailable");
  });

  it.each([
    ["no element", writeCommand([])],
    [
      "501 elements",
      writeCommand(
        Array.from({ length: 501 }, (_, index) =>
          bandElement({
            key: `size_band:51_to_200:sales${String(index)}`,
          }),
        ),
      ),
    ],
    ["a repeated key", writeCommand([element(), element()])],
    [
      "a key that is not the one its parts compose",
      writeCommand([element({ key: "company:x:sales" })]),
    ],
    ["an unknown level", writeCommand([element({ level: "team" as never })])],
    [
      "an unknown team",
      writeCommand([element({ functionKey: "data" as never })]),
    ],
    [
      "the team other",
      writeCommand([element({ functionKey: "other" as never })]),
    ],
    [
      "a company that is not an id",
      writeCommand([element({ marketCompanyId: "x" })]),
    ],
    [
      "a company row with a band",
      writeCommand([element({ sizeBand: "51_to_200" })]),
    ],
    [
      "a band row with a company",
      writeCommand([bandElement({ marketCompanyId: ids.a })]),
    ],
    [
      "an unknown band",
      writeCommand([bandElement({ sizeBand: "huge" as never })]),
    ],
    [
      "an unknown action",
      writeCommand([element({ action: "merge" as never })]),
    ],
    [
      "an unknown status",
      writeCommand([element({ status: "maybe" as never })]),
    ],
    [
      "a usable row with no median",
      writeCommand([element({ medianMonths: null })]),
    ],
    ["a median of 0", writeCommand([element({ medianMonths: 0 })])],
    ["a median of 1201", writeCommand([element({ medianMonths: 1201 })])],
    [
      "an insufficient row with a median",
      writeCommand([element({ status: "insufficient" })]),
    ],
    ["a stint count of 0", writeCommand([element({ stintCount: 0 })])],
    [
      "a stint count above ten million",
      writeCommand([element({ stintCount: 10_000_001 })]),
    ],
    [
      "a fingerprint that is not hex",
      writeCommand([element({ fingerprint: "XYZ" })]),
    ],
    ["no fingerprint", writeCommand([element({ fingerprint: null })])],
    [
      "a delete that carries a status",
      writeCommand([{ ...deleteElement(), status: "usable" }]),
    ],
    [
      "a delete that carries a count",
      writeCommand([{ ...deleteElement(), stintCount: 3 }]),
    ],
    [
      "a delete that carries a fingerprint",
      writeCommand([{ ...deleteElement(), fingerprint }]),
    ],
    ["a rule version of 0", { ...writeCommand([element()]), ruleVersion: 0 }],
    [
      "a policy version of 0",
      { ...writeCommand([element()]), policyVersion: 0 },
    ],
  ])("refuses %s before any query", async (_name, command) => {
    const { execute, port } = repository(writeRow());
    await expect(port.writeTenureBaselines(command)).rejects.toThrow(
      "database unavailable",
    );
    expect(execute).not.toHaveBeenCalled();
  });
});

const loadSettings = {
  minCompanyStints: 10,
  minSizeBandStints: 30,
  maxAgeYears: 6,
  typicalFromPercent: 75,
  longerFromPercent: 125,
  muchLongerFromPercent: 200,
};
const storedRow = (overrides: Record<string, unknown> = {}) => ({
  status: "usable",
  medianMonths: 13,
  stintCount: 12,
  computedOn: "2026-11-23",
  ...overrides,
});
const answer = (overrides: Record<string, unknown> = {}) => ({
  marketCompanyId: ids.a,
  functionKey: "engineering",
  tracked: true,
  sizeBand: "51_to_200",
  company: storedRow(),
  sizeBandBaseline: storedRow({ medianMonths: 12, stintCount: 37 }),
  ...overrides,
});
const loadRow = (
  baselinesJson: unknown,
  overrides: Record<string, unknown> = {},
) => [
  {
    outcome: "loaded",
    policyVersion: 4,
    settingsJson: loadSettings,
    baselinesJson,
    ...overrides,
  },
];
const loadCommand = {
  pairs: [
    { marketCompanyId: ids.a, functionKey: "engineering" },
    { marketCompanyId: ids.a, functionKey: "engineering" },
    { marketCompanyId: ids.b, functionKey: "other" },
  ],
} as const;
const loadedAnswers = [
  answer(),
  answer({
    marketCompanyId: ids.b,
    functionKey: "other",
    company: null,
    sizeBandBaseline: null,
  }),
];

describe("loading stored tenure baselines", () => {
  it("calls the door with the distinct pairs read by position, every operand cast", async () => {
    const { execute, port } = repository(loadRow(loadedAnswers));
    await port.loadTenureBaselines(loadCommand);
    const text = execute.mock.calls[0]![0].join("?");
    expect(text).toContain("from private.load_tenure_baselines(");
    expect(text).toContain("?::pg_catalog.uuid[]");
    expect(text).toContain("?::pg_catalog.text[]");
    expect(execute.mock.calls[0]!.slice(1)).toEqual([
      [ids.a, ids.b],
      ["engineering", "other"],
    ]);
  });

  it("sends ids in lowercase", async () => {
    const { execute, port } = repository(loadRow(loadedAnswers));
    await port.loadTenureBaselines({
      pairs: loadCommand.pairs.map((pair) => ({
        ...pair,
        marketCompanyId: pair.marketCompanyId.toUpperCase(),
      })),
    });
    expect(execute.mock.calls[0]![1]).toEqual([ids.a, ids.b]);
  });

  it("reads the six settings and every stored row", async () => {
    const { port } = repository(loadRow(loadedAnswers));
    await expect(port.loadTenureBaselines(loadCommand)).resolves.toEqual({
      baselines: [
        {
          company: {
            computedOn: "2026-11-23",
            medianMonths: 13,
            status: "usable",
            stintCount: 12,
          },
          functionKey: "engineering",
          marketCompanyId: ids.a,
          sizeBand: "51_to_200",
          sizeBandBaseline: {
            computedOn: "2026-11-23",
            medianMonths: 12,
            status: "usable",
            stintCount: 37,
          },
          tracked: true,
        },
        {
          company: null,
          functionKey: "other",
          marketCompanyId: ids.b,
          sizeBand: "51_to_200",
          sizeBandBaseline: null,
          tracked: true,
        },
      ],
      outcome: "loaded",
      policyVersion: 4,
      settings: loadSettings,
    });
  });

  it("reads an insufficient row without a median and an untracked company with nothing", async () => {
    const { port } = repository(
      loadRow([
        answer({
          company: storedRow({
            status: "insufficient",
            medianMonths: null,
            stintCount: 4,
          }),
        }),
        answer({
          marketCompanyId: ids.b,
          functionKey: "other",
          tracked: false,
          sizeBand: null,
          company: null,
          sizeBandBaseline: null,
        }),
      ]),
    );
    const result = await port.loadTenureBaselines(loadCommand);
    if (result.outcome !== "loaded") throw new Error("expected loaded");
    expect(result.baselines[0]!.company).toEqual({
      computedOn: "2026-11-23",
      medianMonths: null,
      status: "insufficient",
      stintCount: 4,
    });
    expect(result.baselines[1]).toMatchObject({
      tracked: false,
      sizeBand: null,
    });
  });

  it("reads invalid_request, which carries nothing else", async () => {
    const { port } = repository([
      {
        outcome: "invalid_request",
        policyVersion: null,
        settingsJson: null,
        baselinesJson: null,
      },
    ]);
    await expect(port.loadTenureBaselines(loadCommand)).resolves.toEqual({
      outcome: "invalid_request",
    });
  });

  it.each([
    ["an unknown outcome", loadRow(loadedAnswers, { outcome: "ok" })],
    ["an extra row key", [{ ...loadRow(loadedAnswers)[0], extra: 1 }]],
    [
      "an invalid_request that carries settings",
      [
        {
          outcome: "invalid_request",
          policyVersion: null,
          settingsJson: loadSettings,
          baselinesJson: null,
        },
      ],
    ],
    ["a policy version of 0", loadRow(loadedAnswers, { policyVersion: 0 })],
    [
      "a setting below its limit",
      loadRow(loadedAnswers, {
        settingsJson: {
          ...loadSettings,
          tenureTypical: 1,
          typicalFromPercent: 100,
        },
      }),
    ],
    [
      "a missing setting",
      loadRow(loadedAnswers, {
        settingsJson: { minCompanyStints: 10 },
      }),
    ],
    ["answers that are not an array", loadRow({})],
    ["a missing pair", loadRow([answer()])],
    ["a pair twice", loadRow([answer(), answer(), ...loadedAnswers.slice(1)])],
    [
      "a pair that was not asked",
      loadRow([
        ...loadedAnswers,
        answer({ marketCompanyId: "33333333-3333-4333-8333-333333333333" }),
      ]),
    ],
    ["answers out of order", loadRow([...loadedAnswers].reverse())],
    [
      "an extra answer key",
      loadRow([{ ...answer(), extra: 1 }, loadedAnswers[1]]),
    ],
    [
      "a company id that is not canonical",
      loadRow([
        answer({ marketCompanyId: ids.a.toUpperCase() }),
        loadedAnswers[1],
      ]),
    ],
    [
      "an unknown team",
      loadRow([answer({ functionKey: "data" }), loadedAnswers[1]]),
    ],
    [
      "a tracked flag that is not a boolean",
      loadRow([answer({ tracked: "yes" }), loadedAnswers[1]]),
    ],
    [
      "an unknown band",
      loadRow([answer({ sizeBand: "huge" }), loadedAnswers[1]]),
    ],
    [
      "an untracked company with a row",
      loadRow([answer({ tracked: false }), loadedAnswers[1]]),
    ],
    [
      "a band row for a company with no band",
      loadRow([answer({ sizeBand: null }), loadedAnswers[1]]),
    ],
    [
      "a row for the team other",
      loadRow([
        answer(),
        answer({ marketCompanyId: ids.b, functionKey: "other" }),
      ]),
    ],
    [
      "a stored row with an unknown status",
      loadRow([
        answer({ company: storedRow({ status: "stale" }) }),
        loadedAnswers[1],
      ]),
    ],
    [
      "a usable row with no median",
      loadRow([
        answer({ company: storedRow({ medianMonths: null }) }),
        loadedAnswers[1],
      ]),
    ],
    [
      "an insufficient row with a median",
      loadRow([
        answer({ company: storedRow({ status: "insufficient" }) }),
        loadedAnswers[1],
      ]),
    ],
    [
      "a median above 1200",
      loadRow([
        answer({ company: storedRow({ medianMonths: 1201 }) }),
        loadedAnswers[1],
      ]),
    ],
    [
      "a stored count of 0",
      loadRow([
        answer({ company: storedRow({ stintCount: 0 }) }),
        loadedAnswers[1],
      ]),
    ],
    [
      "a computed day that is not a day",
      loadRow([
        answer({ company: storedRow({ computedOn: "2026-02-30" }) }),
        loadedAnswers[1],
      ]),
    ],
    [
      "an extra key on a stored row",
      loadRow([
        answer({ company: { ...storedRow(), extra: 1 } }),
        loadedAnswers[1],
      ]),
    ],
  ])("refuses %s", async (_name, rows) => {
    const { port } = repository(rows);
    await expect(port.loadTenureBaselines(loadCommand)).rejects.toThrow(
      "database unavailable",
    );
  });

  it.each([
    ["no pair", { pairs: [] }],
    [
      "1001 pairs",
      {
        pairs: Array.from({ length: 1001 }, (_, index) => ({
          marketCompanyId: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
          functionKey: "sales",
        })),
      },
    ],
    [
      "an id that is not an id",
      { pairs: [{ marketCompanyId: "x", functionKey: "sales" }] },
    ],
    [
      "an unknown team",
      { pairs: [{ marketCompanyId: ids.a, functionKey: "data" }] },
    ],
  ])("refuses %s before any query", async (_name, command) => {
    const { execute, port } = repository(loadRow(loadedAnswers));
    await expect(
      port.loadTenureBaselines(command as unknown as typeof loadCommand),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("the repository's failures", () => {
  it("turns a failing query into the runtime error, saying nothing of the cause", async () => {
    const execute = vi
      .fn<TenureBaselineQueryExecutor>()
      .mockRejectedValue(new Error("connection says PRIVATE"));
    const port = createTenureBaselineRepository(
      execute,
      () => new Error("database unavailable"),
    );
    await expect(port.claimTenureBaselineGroups(claimCommand)).rejects.toThrow(
      "database unavailable",
    );
    await expect(
      port.writeTenureBaselines(writeCommand([element()])),
    ).rejects.toThrow("database unavailable");
    await expect(port.loadTenureBaselines(loadCommand)).rejects.toThrow(
      "database unavailable",
    );
  });
});

describe("the doors' runtime", () => {
  beforeEach(() => {
    prisma.query.mockReset();
    prisma.disconnect.mockClear();
  });

  it("are served to the worker runtime only", async () => {
    prisma.query
      .mockResolvedValueOnce(claimRow([companyGroup()]))
      .mockResolvedValueOnce(writeRow({ written: 1, deleted: 0 }))
      .mockResolvedValueOnce(loadRow(loadedAnswers));
    const worker = createDatabase("postgresql://worker.invalid/db", {
      runtime: "worker",
    });
    await expect(
      worker.claimTenureBaselineGroups(claimCommand),
    ).resolves.toMatchObject({ outcome: "claimed" });
    await expect(
      worker.writeTenureBaselines(writeCommand([element()])),
    ).resolves.toMatchObject({ outcome: "written" });
    await expect(
      worker.loadTenureBaselines(loadCommand),
    ).resolves.toMatchObject({
      outcome: "loaded",
    });
    await worker.close();
    await expect(
      worker.claimTenureBaselineGroups(claimCommand),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      worker.writeTenureBaselines(writeCommand([element()])),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      worker.loadTenureBaselines(loadCommand),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    const web = createDatabase("postgresql://web.invalid/db", {
      runtime: "web",
    });
    const asWorker = web as unknown as typeof worker;
    await expect(
      asWorker.claimTenureBaselineGroups(claimCommand),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      asWorker.writeTenureBaselines(writeCommand([element()])),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      asWorker.loadTenureBaselines(loadCommand),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await web.close();
    expect(prisma.query).toHaveBeenCalledTimes(3);
  });
});
