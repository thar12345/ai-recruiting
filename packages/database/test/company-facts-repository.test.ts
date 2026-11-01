import { describe, expect, it, vi } from "vitest";

import type { CompanySnapshotWrite } from "@provena/application";

import {
  createCompanyFactsRepository,
  type CompanyFactsQueryExecutor,
} from "../src/company-facts-repository.js";

const ids = {
  claim: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  job: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
} as const;

const safeError = "Company facts database unavailable.";

function repository(rows: unknown) {
  const execute = vi.fn().mockResolvedValue(rows);
  return {
    execute,
    port: createCompanyFactsRepository(
      execute as unknown as CompanyFactsQueryExecutor,
      () => new Error(safeError),
    ),
  };
}

function sqlText(call: readonly unknown[]): string {
  return (call[0] as readonly string[]).join("?");
}

const snapshot: CompanySnapshotWrite = Object.freeze({
  acquisitionStatus: null,
  growthPctTwelveMonthToday: 12.5,
  headcountTotal: 180,
  ipoOn: null,
  lastFundraiseOn: "2024-06-01",
  lastRoundType: "series_c",
  name: "Synthetic Anrok",
  logoUrl: "https://media.example.invalid/company.jpg",
  provider: "crust",
  providerCompanyId: "900101",
  totalInvestmentUsd: 90_000_000,
  yearFounded: 2019,
});

describe("recordSnapshots", () => {
  it("sends the name, headcount, last round type and last round date", async () => {
    const { execute, port } = repository([]);

    await port.recordSnapshots({
      claimToken: ids.claim,
      jobId: ids.job,
      snapshots: [snapshot],
    });

    const call = execute.mock.calls[0]!;
    const wireRows = JSON.parse(call[3] as string) as Record<string, unknown>[];
    expect(wireRows).toEqual([
      {
        acquisitionStatus: null,
        description: null,
        headcountGrowth12mBp: 1250,
        headcountTotal: 180,
        ipoOn: null,
        lastFundraiseOn: "2024-06-01",
        lastRoundType: "series_c",
        matched: true,
        name: "Synthetic Anrok",
        logoUrl: "https://media.example.invalid/company.jpg",
        provider: "crust",
        providerCompanyId: "900101",
        totalInvestmentUsd: 90_000_000,
        yearFounded: 2019,
      },
    ]);
  });

  it("sends nulls when the snapshot carries none", async () => {
    const { execute, port } = repository([]);

    await port.recordSnapshots({
      claimToken: ids.claim,
      jobId: ids.job,
      snapshots: [
        {
          ...snapshot,
          headcountTotal: null,
          lastFundraiseOn: null,
          lastRoundType: null,
          name: null,
        },
      ],
    });

    const wireRows = JSON.parse(execute.mock.calls[0]![3] as string) as Record<
      string,
      unknown
    >[];
    expect(wireRows[0]).toMatchObject({
      headcountTotal: null,
      lastFundraiseOn: null,
      lastRoundType: null,
      name: null,
    });
  });

  it("raises the injected error when the query fails", async () => {
    const execute = vi.fn().mockRejectedValue(new Error("boom"));
    const port = createCompanyFactsRepository(
      execute as unknown as CompanyFactsQueryExecutor,
      () => new Error(safeError),
    );

    await expect(
      port.recordSnapshots({
        claimToken: ids.claim,
        jobId: ids.job,
        snapshots: [snapshot],
      }),
    ).rejects.toThrow(safeError);
  });
});

describe("loadCompanyFacts", () => {
  const baseRow = {
    acquisitionStatus: null,
    fundingRounds: [],
    headcountGrowth12mBp: 2500,
    headcountTotal: 180,
    historyPoints: [],
    historyStatus: "none",
    ipoOn: null,
    lastFundraiseOn: "2024-06-01",
    lastRoundType: "series_c",
    name: "Synthetic Anrok",
    logoUrl: "https://media.example.invalid/company.jpg",
    providerCompanyId: "900101",
    snapshotObservedAt: new Date("2026-09-25T00:00:00.000Z"),
    totalInvestmentUsd: 90_000_000,
    yearFounded: 2019,
  };

  it("selects the four stage and size columns", async () => {
    const { execute, port } = repository([]);

    await port.loadCompanyFacts("crust", ["900101"]);

    const text = sqlText(execute.mock.calls[0]!);
    expect(text).toContain("headcount_total");
    expect(text).toContain("last_round_type");
    expect(text).toContain("last_fundraise_on");
    expect(text).toContain("funding_rounds");
  });

  it("maps a Date, a string and a null last fundraise date", async () => {
    const { port } = repository([
      { ...baseRow, lastFundraiseOn: new Date("2024-06-01T00:00:00.000Z") },
      {
        ...baseRow,
        lastFundraiseOn: "2023-01-15",
        providerCompanyId: "900102",
      },
      { ...baseRow, lastFundraiseOn: null, providerCompanyId: 900103 },
    ]);

    const result = await port.loadCompanyFacts("crust", [
      "900101",
      "900102",
      "900103",
    ]);

    expect(result.get("900101")?.lastFundraiseOn).toBe("2024-06-01");
    expect(result.get("900102")?.lastFundraiseOn).toBe("2023-01-15");
    expect(result.get("900103")?.lastFundraiseOn).toBeNull();
    expect(result.get("900101")?.lastRoundType).toBe("series_c");
  });

  it("maps a headcount given as a number, a string, a bigint or null", async () => {
    const { port } = repository([
      { ...baseRow, headcountTotal: 180 },
      { ...baseRow, headcountTotal: "250", providerCompanyId: 900102 },
      { ...baseRow, headcountTotal: 400n, providerCompanyId: 900103 },
      { ...baseRow, headcountTotal: null, providerCompanyId: 900104 },
    ]);

    const result = await port.loadCompanyFacts("crust", [
      "900101",
      "900102",
      "900103",
      "900104",
    ]);

    expect(result.get("900101")?.headcountTotal).toBe(180);
    expect(result.get("900102")?.headcountTotal).toBe(250);
    expect(result.get("900103")?.headcountTotal).toBe(400);
    expect(result.get("900104")?.headcountTotal).toBeNull();
  });

  it("keeps valid rounds in order and drops one with no date or no type", async () => {
    const { port } = repository([
      {
        ...baseRow,
        fundingRounds: [
          {
            amountUsd: 5_000_000,
            announcedOn: "2019-03-15",
            roundType: "seed",
          },
          { amountUsd: null, announcedOn: "2021-05-15", roundType: "series_b" },
          { amountUsd: 1, announcedOn: null, roundType: "series_c" },
          { amountUsd: 1, announcedOn: "2022-01-01", roundType: "" },
          {
            amountUsd: "9000000",
            announcedOn: "2023-02-15",
            roundType: "series_c",
          },
        ],
      },
    ]);

    const result = await port.loadCompanyFacts("crust", ["900101"]);

    expect(result.get("900101")?.fundingRounds).toEqual([
      { amountUsd: 5_000_000, announcedOn: "2019-03-15", roundType: "seed" },
      { amountUsd: null, announcedOn: "2021-05-15", roundType: "series_b" },
      {
        amountUsd: 9_000_000,
        announcedOn: "2023-02-15",
        roundType: "series_c",
      },
    ]);
  });

  it("returns empty rounds when the column is absent or not an array", async () => {
    const withoutRounds: Record<string, unknown> = { ...baseRow };
    delete withoutRounds.fundingRounds;
    const { port } = repository([
      withoutRounds,
      { ...baseRow, fundingRounds: "oops", providerCompanyId: 900102 },
    ]);

    const result = await port.loadCompanyFacts("crust", ["900101", "900102"]);

    expect(result.get("900101")?.fundingRounds).toEqual([]);
    expect(result.get("900102")?.fundingRounds).toEqual([]);
  });

  it("makes no query for an empty id list", async () => {
    const { execute, port } = repository([]);

    const result = await port.loadCompanyFacts("crust", []);

    expect(result.size).toBe(0);
    expect(execute).not.toHaveBeenCalled();
  });

  it("raises the injected error when the query fails", async () => {
    const execute = vi.fn().mockRejectedValue(new Error("boom"));
    const port = createCompanyFactsRepository(
      execute as unknown as CompanyFactsQueryExecutor,
      () => new Error(safeError),
    );

    await expect(port.loadCompanyFacts("crust", ["900101"])).rejects.toThrow(
      safeError,
    );
  });
});

describe("the provider-keyed doors (PRO-481, PRO-485)", () => {
  const exaRow = {
    acquisitionStatus: null,
    fundingRounds: [],
    headcountGrowth12mBp: null,
    headcountTotal: 120,
    historyPoints: [],
    historyStatus: "none",
    ipoOn: null,
    lastFundraiseOn: "2026-09-01",
    lastRoundType: "series_b",
    name: "Northwind Synthetic",
    providerCompanyId: "synthetic-company-1",
    snapshotObservedAt: new Date("2026-10-14T00:00:00.000Z"),
    totalInvestmentUsd: 4_717_125_000,
    yearFounded: 2018,
  };

  it("loads by provider and text ids, and reads a Crust id back as text", async () => {
    const { execute, port } = repository([
      { ...exaRow, providerCompanyId: "900101" },
    ]);
    const result = await port.loadCompanyFacts("crust", ["900101"]);
    expect(result.get("900101")).toMatchObject({
      provider: "crust",
      providerCompanyId: "900101",
    });
    const call = execute.mock.calls[0]!;
    expect(String(call[0].join("?"))).toContain("private.load_company_facts(");
    expect(call.slice(1)).toEqual(["crust", ["900101"]]);
  });

  it("loads an Exa company by its opaque text id and labels the view Exa", async () => {
    const { execute, port } = repository([exaRow]);
    const result = await port.loadCompanyFacts("exa", ["synthetic-company-1"]);
    expect(result.get("synthetic-company-1")).toMatchObject({
      headcountTotal: 120,
      lastFundraiseOn: "2026-09-01",
      provider: "exa",
      providerCompanyId: "synthetic-company-1",
      totalInvestmentUsd: 4_717_125_000,
    });
    expect(execute.mock.calls[0]!.slice(1)).toEqual([
      "exa",
      ["synthetic-company-1"],
    ]);
  });

  it("sends an Exa snapshot under its provider with the text id unchanged", async () => {
    const { execute, port } = repository([]);
    await port.recordSnapshots({
      claimToken: ids.claim,
      jobId: ids.job,
      snapshots: [
        {
          ...snapshot,
          lastRoundType: "series_b",
          provider: "exa",
          providerCompanyId: "synthetic-company-1",
        },
      ],
    });
    const wireRows = JSON.parse(execute.mock.calls[0]![3] as string) as Record<
      string,
      unknown
    >[];
    expect(wireRows[0]).toMatchObject({
      provider: "exa",
      providerCompanyId: "synthetic-company-1",
    });
  });

  it("sends an Exa snapshot's description and reads it back, null when the column holds none", async () => {
    const { execute, port } = repository([
      { ...exaRow, description: "Sells scheduling software to businesses." },
      {
        ...exaRow,
        description: null,
        providerCompanyId: "synthetic-company-2",
      },
      { ...exaRow, description: "", providerCompanyId: "synthetic-company-3" },
      { ...exaRow, providerCompanyId: "synthetic-company-4" },
    ]);
    const loaded = await port.loadCompanyFacts("exa", [
      "synthetic-company-1",
      "synthetic-company-2",
      "synthetic-company-3",
      "synthetic-company-4",
    ]);
    expect(sqlText(execute.mock.calls[0]!)).toContain("description");
    expect([...loaded.values()].map((view) => view.description)).toEqual([
      "Sells scheduling software to businesses.",
      null,
      null,
      null,
    ]);

    await port.recordSnapshots({
      claimToken: ids.claim,
      jobId: ids.job,
      snapshots: [
        {
          ...snapshot,
          description: "Sells scheduling software to businesses.",
          provider: "exa",
          providerCompanyId: "synthetic-company-1",
        },
      ],
    });
    const wireRows = JSON.parse(execute.mock.calls[1]![3] as string) as Record<
      string,
      unknown
    >[];
    expect(wireRows[0]).toMatchObject({
      description: "Sells scheduling software to businesses.",
    });
  });

  it("reads when a description lookup last answered, null for a company never looked up", async () => {
    const { port } = repository([
      { ...exaRow, descriptionObservedAt: new Date("2026-10-20T10:00:00Z") },
      {
        ...exaRow,
        descriptionObservedAt: "2026-10-21T10:00:00.000Z",
        providerCompanyId: "synthetic-company-2",
      },
      { ...exaRow, descriptionObservedAt: null, providerCompanyId: "c3" },
      { ...exaRow, descriptionObservedAt: "", providerCompanyId: "c4" },
    ]);
    const loaded = await port.loadCompanyFacts("exa", ["a", "b", "c", "d"]);
    expect(
      [...loaded.values()].map((view) => view.descriptionObservedAt),
    ).toEqual([
      "2026-10-20T10:00:00.000Z",
      "2026-10-21T10:00:00.000Z",
      null,
      null,
    ]);
  });

  it("sends a lookup that found no entity as unmatched, and reserves a description under its own kind", async () => {
    const { execute, port } = repository([]);
    await port.recordSnapshots({
      claimToken: ids.claim,
      jobId: ids.job,
      snapshots: [
        {
          ...snapshot,
          matched: false,
          provider: "exa",
          providerCompanyId: "synthetic-company-1",
        },
      ],
    });
    const wireRows = JSON.parse(execute.mock.calls[0]![3] as string) as Record<
      string,
      unknown
    >[];
    expect(wireRows[0]).toMatchObject({ matched: false });

    const reserving = repository([]);
    await reserving.port.reserveSnapshots({
      claimToken: ids.claim,
      companyIds: ["synthetic-company-1"],
      jobId: ids.job,
      kind: "description",
      provider: "exa",
    });
    expect(reserving.execute.mock.calls[0]!.slice(1)).toContain("description");
    await reserving.port.reserveSnapshots({
      claimToken: ids.claim,
      companyIds: ["synthetic-company-1"],
      jobId: ids.job,
      provider: "exa",
    });
    expect(reserving.execute.mock.calls[1]!.slice(1)).toContain("snapshot");
  });

  it("records history under the crust provider with the id as text", async () => {
    const { execute, port } = repository([]);
    await port.recordHistory({
      claimToken: ids.claim,
      companyId: "900101",
      jobId: ids.job,
      status: "unavailable",
      write: null,
    });
    const call = execute.mock.calls[0]!;
    expect(String(call[0].join("?"))).toContain("'crust'::pg_catalog.text");
    expect(call.slice(1, 4)).toEqual([ids.job, ids.claim, "900101"]);
  });

  it("reserves snapshots under the named provider with text ids and reads them back as text", async () => {
    for (const [provider, id] of [
      ["crust", "900101"],
      ["exa", "synthetic-company-1"],
    ] as const) {
      const { execute, port } = repository([
        { companyId: id, outcome: "reserve" },
      ]);
      const result = await port.reserveSnapshots({
        claimToken: ids.claim,
        companyIds: [id],
        jobId: ids.job,
        provider,
      });
      expect(result.get(id)).toBe("reserve");
      const call = execute.mock.calls[0]!;
      expect(call).toContain(provider);
      expect(call).toContainEqual([id]);
    }
  });

  it("reserves history under the crust provider with text ids", async () => {
    const { execute, port } = repository([
      { companyId: "900101", outcome: "reserve" },
    ]);
    const result = await port.reserveHistory({
      claimToken: ids.claim,
      companyIds: ["900101"],
      jobId: ids.job,
      runId: "55555555-5555-4555-8555-555555555555",
    });
    expect(result.get("900101")).toBe("reserve");
    const call = execute.mock.calls[0]!;
    expect(String(call[0].join("?"))).toContain("'crust'::pg_catalog.text");
    expect(call).toContainEqual(["900101"]);
  });
});
