import { describe, expect, it, vi } from "vitest";

import {
  findPersonalDataMatches,
  tenureBaselineGroupKey,
  type TenureBaselineRunSettings,
  type TenureBaselineSettings,
  type TenureHistogram,
} from "@provena/domain";

import {
  loadTenureBaselines,
  runTenureBaselineBatch,
  tenureBaselineBatchSize,
  type ClaimedTenureBaselineGroup,
  type ClaimTenureBaselineGroupsPortResult,
  type LoadTenureBaselinesPortResult,
  type StoredTenureBaselineAnswer,
  type TenureBaselineWorkerPort,
  type WriteTenureBaselinesCommand,
  type WriteTenureBaselinesPortResult,
} from "../../src/index.ts";

const id = (n: number) =>
  `5e1f${String(n).padStart(4, "0")}-b3c4-4d5e-9f60-a7b8c9d0e1f2`;
const now = new Date("2026-11-29T10:00:00.000Z");
const runSettings: TenureBaselineRunSettings = {
  minCompanyStints: 10,
  minSizeBandStints: 30,
  maxAgeYears: 6,
};
const settings: TenureBaselineSettings = {
  ...runSettings,
  typicalFromPercent: 75,
  longerFromPercent: 125,
  muchLongerFromPercent: 200,
};
const fingerprint = "a".repeat(32);

function group(
  overrides: Readonly<Record<string, unknown>> = {},
): ClaimedTenureBaselineGroup {
  return {
    functionKey: "engineering",
    key: tenureBaselineGroupKey("company", id(1), "engineering"),
    level: "company",
    marketCompanyId: id(1),
    sizeBand: null,
    reason: "missing",
    fingerprint,
    histogram: [[12, 12]],
    ...overrides,
  } as ClaimedTenureBaselineGroup;
}

function claimed(
  groups: readonly ClaimedTenureBaselineGroup[],
  overrides: { cutoffMonth?: string } = {},
): ClaimTenureBaselineGroupsPortResult {
  return {
    cutoffMonth: overrides.cutoffMonth ?? "2020-11-01",
    groups,
    outcome: "claimed",
    policyVersion: 3,
    settings: runSettings,
  };
}

function doors(
  claim: ClaimTenureBaselineGroupsPortResult,
  write: WriteTenureBaselinesPortResult = {
    deleted: 0,
    outcome: "written",
    skipped: [],
    written: 1,
  },
) {
  return {
    claimTenureBaselineGroups: vi.fn(async () => claim),
    writeTenureBaselines: vi.fn(async () => write),
  };
}

function writtenCommand(
  port: ReturnType<typeof doors>,
): WriteTenureBaselinesCommand {
  const call = port.writeTenureBaselines.mock.calls[0] as unknown as [
    WriteTenureBaselinesCommand,
  ];
  return call[0];
}

describe("runTenureBaselineBatch", () => {
  it("claims the groups due for this month under the current rule and writes the baselines it computes", async () => {
    const port = doors(
      claimed([
        group({
          histogram: [
            [6, 1],
            [8, 2],
            [10, 1],
            [12, 2],
            [14, 2],
            [16, 1],
            [18, 1],
            [20, 1],
            [24, 1],
          ],
        }),
        group({
          functionKey: "sales",
          key: tenureBaselineGroupKey("company", id(1), "sales"),
          histogram: [
            [5, 1],
            [9, 2],
            [15, 1],
          ],
        }),
        group({
          functionKey: "engineering",
          key: tenureBaselineGroupKey("size_band", "51_to_200", "engineering"),
          level: "size_band",
          marketCompanyId: null,
          sizeBand: "51_to_200",
          histogram: [[12, 37]],
        }),
        group({
          functionKey: "design",
          key: tenureBaselineGroupKey("size_band", "up_to_10", "design"),
          level: "size_band",
          marketCompanyId: null,
          sizeBand: "up_to_10",
          histogram: [[13, 29]],
        }),
      ]),
      { deleted: 0, outcome: "written", skipped: [], written: 4 },
    );
    const result = await runTenureBaselineBatch(
      { doors: port, now: () => now },
      { excludedKeys: [] },
    );
    expect(port.claimTenureBaselineGroups).toHaveBeenCalledWith({
      excludedKeys: [],
      figuresAsOf: "2026-11-01",
      limit: tenureBaselineBatchSize,
      ruleVersion: 1,
    });
    const command = writtenCommand(port);
    expect(command.ruleVersion).toBe(1);
    expect(command.policyVersion).toBe(3);
    expect(
      command.baselines.map((element) => [
        element.key,
        element.action,
        element.status,
        element.medianMonths,
        element.stintCount,
        element.fingerprint,
      ]),
    ).toEqual([
      [`company:${id(1)}:engineering`, "upsert", "usable", 13, 12, fingerprint],
      [
        `company:${id(1)}:sales`,
        "upsert",
        "insufficient",
        null,
        4,
        fingerprint,
      ],
      [
        "size_band:51_to_200:engineering",
        "upsert",
        "usable",
        12,
        37,
        fingerprint,
      ],
      [
        "size_band:up_to_10:design",
        "upsert",
        "insufficient",
        null,
        29,
        fingerprint,
      ],
    ]);
    expect(result).toEqual({
      counts: {
        claimed: 4,
        deleted: 0,
        insufficient: 2,
        invalidRequest: 0,
        policyChanged: 0,
        skippedCompanyMissing: 0,
        skippedOlderRule: 0,
        usable: 2,
        written: 4,
      },
      excludedKeys: [],
      outcome: "continue",
    });
  });

  it("deletes the row of a group with no stays left and sends no value", async () => {
    const port = doors(
      claimed([group({ reason: "empty", fingerprint: null, histogram: null })]),
      { deleted: 1, outcome: "written", skipped: [], written: 0 },
    );
    const result = await runTenureBaselineBatch(
      { doors: port, now: () => now },
      { excludedKeys: [] },
    );
    expect(writtenCommand(port).baselines).toEqual([
      {
        action: "delete",
        fingerprint: null,
        functionKey: "engineering",
        key: `company:${id(1)}:engineering`,
        level: "company",
        marketCompanyId: id(1),
        medianMonths: null,
        sizeBand: null,
        status: null,
        stintCount: null,
      },
    ]);
    expect(result.counts).toMatchObject({ claimed: 1, deleted: 1, usable: 0 });
  });

  it("is done when nothing is due, and writes nothing", async () => {
    const port = doors({
      cutoffMonth: "2020-11-01",
      groups: [],
      outcome: "empty",
      policyVersion: 3,
      settings: runSettings,
    });
    const result = await runTenureBaselineBatch(
      { doors: port, now: () => now },
      { excludedKeys: ["kept"] },
    );
    expect(result).toEqual({
      counts: expect.objectContaining({ claimed: 0, written: 0 }),
      excludedKeys: ["kept"],
      outcome: "done",
    });
    expect(port.writeTenureBaselines).not.toHaveBeenCalled();
  });

  it("passes the keys already set aside to the claim", async () => {
    const port = doors(claimed([group()]));
    await runTenureBaselineBatch(
      { doors: port, now: () => now },
      { excludedKeys: ["a", "b"] },
    );
    expect(port.claimTenureBaselineGroups).toHaveBeenCalledWith(
      expect.objectContaining({ excludedKeys: ["a", "b"] }),
    );
  });

  it("throws when the database refuses the claim, since the request is built here", async () => {
    const port = doors({ outcome: "invalid_request" });
    await expect(
      runTenureBaselineBatch(
        { doors: port, now: () => now },
        { excludedKeys: [] },
      ),
    ).rejects.toThrow("refused");
    expect(port.writeTenureBaselines).not.toHaveBeenCalled();
  });

  it("throws, and writes nothing, when SQL and the domain cut off the stays at different months", async () => {
    const port = doors(claimed([group()], { cutoffMonth: "2020-10-01" }));
    await expect(
      runTenureBaselineBatch(
        { doors: port, now: () => now },
        { excludedKeys: [] },
      ),
    ).rejects.toThrow("cut-off");
    expect(port.writeTenureBaselines).not.toHaveBeenCalled();
  });

  it("follows a changed age limit when it checks the cut-off", async () => {
    const port = doors({
      ...claimed([group()], { cutoffMonth: "2025-11-01" }),
      settings: { ...runSettings, maxAgeYears: 1 },
    } as ClaimTenureBaselineGroupsPortResult);
    await expect(
      runTenureBaselineBatch(
        { doors: port, now: () => now },
        { excludedKeys: [] },
      ),
    ).resolves.toMatchObject({ outcome: "continue" });
  });

  it("claims again, setting nothing aside, when the policy changed between claim and write", async () => {
    const port = doors(claimed([group()]), { outcome: "policy_changed" });
    const result = await runTenureBaselineBatch(
      { doors: port, now: () => now },
      { excludedKeys: ["x"] },
    );
    expect(result).toMatchObject({
      counts: { claimed: 1, policyChanged: 1, written: 0 },
      excludedKeys: ["x"],
      outcome: "continue",
    });
  });

  it("sets aside every key of a write the database refused", async () => {
    const port = doors(
      claimed([
        group(),
        group({
          functionKey: "sales",
          key: tenureBaselineGroupKey("company", id(1), "sales"),
        }),
      ]),
      { outcome: "invalid_request" },
    );
    const result = await runTenureBaselineBatch(
      { doors: port, now: () => now },
      { excludedKeys: ["x"] },
    );
    expect(result.excludedKeys).toEqual([
      "x",
      `company:${id(1)}:engineering`,
      `company:${id(1)}:sales`,
    ]);
    expect(result.counts).toMatchObject({ invalidRequest: 2, written: 0 });
    expect(result.outcome).toBe("continue");
  });

  it("sets aside the keys the database skipped and counts why", async () => {
    const port = doors(
      claimed([
        group(),
        group({
          functionKey: "sales",
          key: tenureBaselineGroupKey("company", id(2), "sales"),
          marketCompanyId: id(2),
        }),
      ]),
      {
        deleted: 0,
        outcome: "written",
        skipped: [
          { key: `company:${id(1)}:engineering`, reason: "older_rule" },
          { key: `company:${id(2)}:sales`, reason: "company_missing" },
        ],
        written: 0,
      },
    );
    const result = await runTenureBaselineBatch(
      { doors: port, now: () => now },
      { excludedKeys: [] },
    );
    expect(result.excludedKeys).toEqual([
      `company:${id(1)}:engineering`,
      `company:${id(2)}:sales`,
    ]);
    expect(result.counts).toMatchObject({
      skippedCompanyMissing: 1,
      skippedOlderRule: 1,
    });
  });

  it("returns keys and counts only", async () => {
    const port = doors(claimed([group()]));
    const result = await runTenureBaselineBatch(
      { doors: port, now: () => now },
      { excludedKeys: [] },
    );
    expect(findPersonalDataMatches(JSON.stringify(result))).toEqual([]);
    expect(Object.keys(result).sort()).toEqual([
      "counts",
      "excludedKeys",
      "outcome",
    ]);
  });
});

function stored(
  status: "usable" | "insufficient",
  medianMonths: number | null,
  stintCount: number,
) {
  return { status, medianMonths, stintCount, computedOn: "2026-11-23" };
}

function answer(
  n: number,
  functionKey: StoredTenureBaselineAnswer["functionKey"],
  overrides: Partial<StoredTenureBaselineAnswer> = {},
): StoredTenureBaselineAnswer {
  return {
    company: null,
    functionKey,
    marketCompanyId: id(n),
    sizeBand: "51_to_200",
    sizeBandBaseline: null,
    tracked: true,
    ...overrides,
  };
}

function reader(result: LoadTenureBaselinesPortResult) {
  return { loadTenureBaselines: vi.fn(async () => result) };
}

function loaded(
  baselines: readonly StoredTenureBaselineAnswer[],
): LoadTenureBaselinesPortResult {
  return { baselines, outcome: "loaded", policyVersion: 4, settings };
}

describe("loadTenureBaselines", () => {
  it("answers each pair from its own level, then from its size band, then with none, in the order asked", async () => {
    const port = reader(
      loaded([
        answer(1, "engineering", {
          company: stored("usable", 24, 12),
          sizeBandBaseline: stored("usable", 30, 100),
        }),
        answer(2, "sales", {
          company: stored("insufficient", null, 4),
          sizeBandBaseline: stored("usable", 20, 41),
        }),
        answer(3, "design", {
          company: stored("insufficient", null, 2),
          sizeBandBaseline: stored("insufficient", null, 22),
        }),
        answer(4, "engineering", { sizeBand: null }),
      ]),
    );
    const result = await loadTenureBaselines({ port }, [
      { marketCompanyId: id(3), functionKey: "design" },
      { marketCompanyId: id(1), functionKey: "engineering" },
      { marketCompanyId: id(4), functionKey: "engineering" },
      { marketCompanyId: id(2), functionKey: "sales" },
    ]);
    if (result.outcome !== "loaded") throw new Error("expected loaded");
    expect(result.policyVersion).toBe(4);
    expect(result.settings).toEqual(settings);
    expect(
      result.answers.map((item) => [
        item.marketCompanyId,
        item.level,
        item.level === "none"
          ? [item.companyStintCount, item.sizeBandStintCount]
          : [item.figure.medianMonths, item.figure.stintCount],
      ]),
    ).toEqual([
      [id(3), "none", [2, 22]],
      [id(1), "company", [24, 12]],
      [id(4), "none", [0, 0]],
      [id(2), "size_band", [20, 41]],
    ]);
  });

  it("asks the database once for the distinct pairs, in lower case", async () => {
    const port = reader(loaded([answer(1, "sales")]));
    const upper = id(1).toUpperCase();
    const result = await loadTenureBaselines({ port }, [
      { marketCompanyId: upper, functionKey: "sales" },
      { marketCompanyId: id(1), functionKey: "sales" },
    ]);
    expect(port.loadTenureBaselines).toHaveBeenCalledTimes(1);
    expect(port.loadTenureBaselines).toHaveBeenCalledWith({
      pairs: [{ marketCompanyId: id(1), functionKey: "sales" }],
    });
    if (result.outcome !== "loaded") throw new Error("expected loaded");
    expect(result.answers).toHaveLength(2);
  });

  it("checks the current minimum again, so a raised minimum hides a stored figure", async () => {
    const port = reader({
      baselines: [
        answer(1, "engineering", { company: stored("usable", 24, 12) }),
      ],
      outcome: "loaded",
      policyVersion: 5,
      settings: { ...settings, minCompanyStints: 15 },
    });
    const result = await loadTenureBaselines({ port }, [
      { marketCompanyId: id(1), functionKey: "engineering" },
    ]);
    if (result.outcome !== "loaded") throw new Error("expected loaded");
    expect(result.answers[0]).toMatchObject({
      level: "none",
      companyStintCount: 12,
    });
  });

  it("answers none for the team other", async () => {
    const port = reader(loaded([answer(1, "other")]));
    const result = await loadTenureBaselines({ port }, [
      { marketCompanyId: id(1), functionKey: "other" },
    ]);
    if (result.outcome !== "loaded") throw new Error("expected loaded");
    expect(result.answers[0]).toMatchObject({ level: "none" });
  });

  it("refuses a bad batch before it reads anything", async () => {
    const port = reader(loaded([]));
    const refused: (readonly {
      marketCompanyId: string;
      functionKey: string;
    }[])[] = [
      [],
      [{ marketCompanyId: "not-an-id", functionKey: "sales" }],
      [{ marketCompanyId: id(1), functionKey: "data" }],
      Array.from({ length: 1001 }, (_, index) => ({
        marketCompanyId: id(index + 1),
        functionKey: "sales",
      })),
    ];
    for (const pairs of refused) {
      await expect(
        loadTenureBaselines(
          { port },
          pairs as Parameters<typeof loadTenureBaselines>[1],
        ),
      ).resolves.toEqual({ outcome: "invalid_request" });
    }
    expect(port.loadTenureBaselines).not.toHaveBeenCalled();
  });

  it("accepts 1000 pairs", async () => {
    const pairs = Array.from({ length: 1000 }, (_, index) => ({
      marketCompanyId: id(index + 1),
      functionKey: "sales" as const,
    }));
    const port = reader(
      loaded(pairs.map((pair, index) => answer(index + 1, pair.functionKey))),
    );
    const result = await loadTenureBaselines({ port }, pairs);
    expect(result.outcome).toBe("loaded");
  });

  it("throws when the database leaves a pair unanswered, answers one twice or answers one not asked", async () => {
    const pairs = [
      { marketCompanyId: id(1), functionKey: "sales" as const },
      { marketCompanyId: id(2), functionKey: "sales" as const },
    ];
    await expect(
      loadTenureBaselines(
        { port: reader(loaded([answer(1, "sales")])) },
        pairs,
      ),
    ).rejects.toThrow("unanswered");
    await expect(
      loadTenureBaselines(
        { port: reader(loaded([answer(1, "sales"), answer(1, "sales")])) },
        pairs,
      ),
    ).rejects.toThrow("not asked");
    await expect(
      loadTenureBaselines(
        {
          port: reader(
            loaded([
              answer(1, "sales"),
              answer(2, "sales"),
              answer(3, "sales"),
            ]),
          ),
        },
        pairs,
      ),
    ).rejects.toThrow("not asked");
  });

  it("throws when the database refuses a batch this module checked", async () => {
    await expect(
      loadTenureBaselines({ port: reader({ outcome: "invalid_request" }) }, [
        { marketCompanyId: id(1), functionKey: "sales" },
      ]),
    ).rejects.toThrow("refused");
  });

  it("returns figures, counts, bands and keys only", async () => {
    const port = reader(
      loaded([
        answer(1, "engineering", {
          company: stored("usable", 24, 12),
          sizeBandBaseline: stored("usable", 30, 100),
        }),
      ]),
    );
    const result = await loadTenureBaselines({ port }, [
      { marketCompanyId: id(1), functionKey: "engineering" },
    ]);
    // A day of the year looks like a phone number to the free-text detector, so the computed day is the one
    // field left out of the scan.
    const text = JSON.stringify(result, (key, value: unknown) =>
      key === "computedOn" ? undefined : value,
    );
    expect(findPersonalDataMatches(text)).toEqual([]);
  });
});
