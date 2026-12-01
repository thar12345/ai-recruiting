import { describe, expect, it } from "vitest";

import {
  bucketMonthlyPoints,
  fundingRoundKey,
  marketCompanyEnrichmentResultCodes,
  marketCompanyEnrichmentStatuses,
  marketHeadcountProviderErrorCodes,
  selectStorableEnrichment,
  talentFunctionCrustdataLabels,
  talentFunctionKeyForCrustdataLabel,
  talentFunctionKeys,
  type MarketCompanyEnrichmentAnswer,
} from "../../src/index.js";

const today = new Date("2026-11-29T10:00:00.000Z");

describe("the function of a Crustdata team name", () => {
  it("maps every label the account returned, whatever its case or spacing", () => {
    for (const key of talentFunctionKeys) {
      const label = talentFunctionCrustdataLabels[key];
      if (label === null) continue;
      for (const variant of [
        label,
        label.toUpperCase(),
        label.toLowerCase().replace(/ /gu, "_"),
        `  ${label.replace(/ /gu, "  ")}  `,
      ]) {
        expect(talentFunctionKeyForCrustdataLabel(variant).functionKey).toBe(
          key,
        );
      }
    }
  });

  it("reads a label with the word and as the same label as its token form", () => {
    expect(
      talentFunctionKeyForCrustdataLabel("customer_success_and_support"),
    ).toEqual({
      functionKey: "customer_success",
      providerLabel: "customer_success_and_support",
    });
    expect(
      talentFunctionKeyForCrustdataLabel("Customer Success and Support"),
    ).toEqual({
      functionKey: "customer_success",
      providerLabel: "Customer Success and Support",
    });
  });

  it("gives an unmapped name the function other and keeps the name, trimmed", () => {
    expect(
      talentFunctionKeyForCrustdataLabel("  Real Estate Services "),
    ).toEqual({
      functionKey: "other",
      providerLabel: "Real Estate Services",
    });
    expect(talentFunctionKeyForCrustdataLabel("Other").functionKey).toBe(
      "other",
    );
    expect(talentFunctionKeyForCrustdataLabel("Sales and Marketing")).toEqual({
      functionKey: "other",
      providerLabel: "Sales and Marketing",
    });
  });
});

describe("the vocabularies", () => {
  it("carries every provider error code and the fetch's own codes", () => {
    for (const code of marketHeadcountProviderErrorCodes) {
      expect(marketCompanyEnrichmentResultCodes).toContain(code);
    }
    expect(marketCompanyEnrichmentResultCodes).toContain("payload_refused");
    expect(marketCompanyEnrichmentResultCodes).toContain("fetch_interrupted");
    expect(new Set(marketCompanyEnrichmentResultCodes).size).toBe(
      marketCompanyEnrichmentResultCodes.length,
    );
  });
});

describe("the round key", () => {
  it("is the day and the round type", () => {
    expect(fundingRoundKey("2024-03-05", "series_b")).toBe(
      "2024-03-05:series_b",
    );
  });
});

describe("monthly bucketing", () => {
  it("keeps the point with the latest day of a month", () => {
    const result = bucketMonthlyPoints(
      [
        { observedOn: "2026-09-20", value: 30 },
        { observedOn: "2026-09-27", value: 41 },
        { observedOn: "2026-09-06", value: 10 },
        { observedOn: "2026-10-04", value: 50 },
      ],
      today,
    );
    expect(result).toEqual({
      droppedCount: 0,
      points: [
        { observedOn: "2026-09-27", periodMonth: "2026-09-01", value: 41 },
        { observedOn: "2026-10-04", periodMonth: "2026-10-01", value: 50 },
      ],
    });
  });

  it("lets the later of two points on one day win", () => {
    const result = bucketMonthlyPoints(
      [
        { observedOn: "2026-09-27", value: 1 },
        { observedOn: "2026-09-27", value: 2 },
      ],
      today,
    );
    expect(result.points.map((point) => point.value)).toEqual([2]);
  });

  it("drops and counts a future month, a month before 2000 and an invalid point", () => {
    const result = bucketMonthlyPoints(
      [
        { observedOn: "2026-12-01", value: 5 },
        { observedOn: "1999-12-31", value: 5 },
        { observedOn: "2026-02-30", value: 5 },
        { observedOn: "not a date", value: 5 },
        { observedOn: "2026-11-01", value: -1 },
        { observedOn: "2026-11-01", value: 1.5 },
        { observedOn: "2026-11-01", value: 10_000_001 },
        { observedOn: "2026-11-02", value: 7 },
      ],
      today,
    );
    expect(result.droppedCount).toBe(7);
    expect(result.points).toEqual([
      { observedOn: "2026-11-02", periodMonth: "2026-11-01", value: 7 },
    ]);
  });

  it("keeps the last 120 months and drops the 121st", () => {
    const points = Array.from({ length: 121 }, (_, index) => {
      const month = new Date(Date.UTC(2016, 11 + index, 1));
      return { observedOn: month.toISOString().slice(0, 10), value: index };
    });
    expect(points[0]?.observedOn).toBe("2016-12-01");
    expect(points.at(-1)?.observedOn).toBe("2026-12-01");
    const result = bucketMonthlyPoints(points.slice(0, 120), today);
    expect(result.points).toHaveLength(120);
    expect(result.droppedCount).toBe(0);
    const longer = bucketMonthlyPoints(
      [{ observedOn: "2016-11-01", value: 9 }, ...points.slice(0, 120)],
      today,
    );
    expect(longer.points).toHaveLength(120);
    expect(longer.points[0]?.periodMonth).toBe("2016-12-01");
    expect(longer.droppedCount).toBe(1);
  });
});

const emptyAnswer: MarketCompanyEnrichmentAnswer = {
  droppedCount: 0,
  functionHeadcount: [],
  functionHeadcountStatus: "stored",
  fundingRounds: [],
  fundingStatus: "stored",
  openJobs: [],
  openJobsStatus: "stored",
};

describe("what an answer may store", () => {
  it("stores a round once per key, newest first, and counts a repeat", () => {
    const payload = selectStorableEnrichment(
      {
        ...emptyAnswer,
        fundingRounds: [
          {
            amountUsd: 5_000_000,
            announcedOn: "2023-01-10",
            leadInvestors: null,
            roundType: "series_a",
          },
          {
            amountUsd: 30_000_000,
            announcedOn: "2025-06-01",
            leadInvestors: null,
            roundType: "series_b",
          },
          {
            amountUsd: 9,
            announcedOn: "2023-01-10",
            leadInvestors: null,
            roundType: "series_a",
          },
        ],
      },
      today,
    );
    expect(payload.fundingRounds.map((round) => round.roundKey)).toEqual([
      "2025-06-01:series_b",
      "2023-01-10:series_a",
    ]);
    expect(payload.fundingRounds[1]?.amountUsd).toBe(5_000_000);
    expect(payload.droppedCount).toBe(1);
  });

  it("drops a round with no real day, a day after tomorrow or a bad round type", () => {
    const base = { amountUsd: null, leadInvestors: null };
    const payload = selectStorableEnrichment(
      {
        ...emptyAnswer,
        fundingRounds: [
          { ...base, announcedOn: "1899-12-31", roundType: "seed" },
          { ...base, announcedOn: "2026-12-01", roundType: "seed" },
          { ...base, announcedOn: "2026-11-30", roundType: "seed" },
          { ...base, announcedOn: "2024-02-30", roundType: "seed" },
          { ...base, announcedOn: "2024-02-01", roundType: "Series A" },
          { ...base, announcedOn: "2024-02-01", roundType: "" },
        ],
      },
      today,
    );
    expect(payload.fundingRounds.map((round) => round.roundKey)).toEqual([
      "2026-11-30:seed",
    ]);
    expect(payload.droppedCount).toBe(5);
  });

  it("stores an amount outside 0 to 10^13 as unknown and a bad investor list as unknown", () => {
    const payload = selectStorableEnrichment(
      {
        ...emptyAnswer,
        fundingRounds: [
          {
            amountUsd: 10_000_000_000_001,
            announcedOn: "2024-01-01",
            leadInvestors: [" Firm One ", "Firm Two"],
            roundType: "seed",
          },
          {
            amountUsd: -1,
            announcedOn: "2024-02-01",
            leadInvestors: [""],
            roundType: "seed",
          },
          {
            amountUsd: 0,
            announcedOn: "2024-03-01",
            leadInvestors: Array.from({ length: 11 }, (_, i) => `Firm ${i}`),
            roundType: "seed",
          },
        ],
      },
      today,
    );
    expect(payload.fundingRounds.map((round) => round.amountUsd)).toEqual([
      0,
      null,
      null,
    ]);
    expect(payload.fundingRounds.map((round) => round.leadInvestors)).toEqual([
      null,
      null,
      ["Firm One", "Firm Two"],
    ]);
    expect(payload.droppedCount).toBe(4);
  });

  it("keeps at most 100 rounds", () => {
    const rounds = Array.from({ length: 105 }, (_, index) => ({
      amountUsd: null,
      announcedOn: new Date(Date.UTC(2000, 0, 1 + index))
        .toISOString()
        .slice(0, 10),
      leadInvestors: null,
      roundType: "seed",
    }));
    const payload = selectStorableEnrichment(
      { ...emptyAnswer, fundingRounds: rounds },
      today,
    );
    expect(payload.fundingRounds).toHaveLength(100);
    expect(payload.droppedCount).toBe(5);
    expect(payload.fundingRounds[0]?.announcedOn).toBe("2000-04-14");
  });

  it("stores headcount by label and month, the function of each label and other with the name kept", () => {
    const payload = selectStorableEnrichment(
      {
        ...emptyAnswer,
        functionHeadcount: [
          { headcount: 10, observedOn: "2026-10-05", providerLabel: "Sales" },
          { headcount: 12, observedOn: "2026-10-26", providerLabel: " Sales " },
          { headcount: 3, observedOn: "2026-10-26", providerLabel: "Pottery" },
          { headcount: 20, observedOn: "2026-11-02", providerLabel: "Sales" },
        ],
      },
      today,
    );
    expect(payload.functionHeadcount).toEqual([
      {
        functionKey: "other",
        headcount: 3,
        observedOn: "2026-10-26",
        periodMonth: "2026-10-01",
        providerLabel: "Pottery",
      },
      {
        functionKey: "sales",
        headcount: 12,
        observedOn: "2026-10-26",
        periodMonth: "2026-10-01",
        providerLabel: "Sales",
      },
      {
        functionKey: "sales",
        headcount: 20,
        observedOn: "2026-11-02",
        periodMonth: "2026-11-01",
        providerLabel: "Sales",
      },
    ]);
    expect(payload.droppedCount).toBe(0);
  });

  it("drops an empty or over-long label and every label after the fortieth", () => {
    const point = (providerLabel: string) => ({
      headcount: 1,
      observedOn: "2026-10-05",
      providerLabel,
    });
    const labels = Array.from({ length: 41 }, (_, index) => `Team ${index}`);
    const payload = selectStorableEnrichment(
      {
        ...emptyAnswer,
        functionHeadcount: [
          point("  "),
          point("x".repeat(101)),
          ...labels.map(point),
          point("Team 40"),
        ],
      },
      today,
    );
    expect(
      new Set(payload.functionHeadcount.map((row) => row.providerLabel)).size,
    ).toBe(40);
    expect(payload.droppedCount).toBe(3);
  });

  it("stores open jobs as company totals by month", () => {
    const payload = selectStorableEnrichment(
      {
        ...emptyAnswer,
        openJobs: [
          { observedOn: "2026-09-01", openJobs: 11 },
          { observedOn: "2026-09-15", openJobs: 14 },
          { observedOn: "2027-01-01", openJobs: 2 },
        ],
      },
      today,
    );
    expect(payload.openJobs).toEqual([
      { observedOn: "2026-09-15", openJobs: 14, periodMonth: "2026-09-01" },
    ]);
    expect(payload.droppedCount).toBe(1);
  });

  it("adds what the adapter left out to what it counts", () => {
    expect(
      selectStorableEnrichment({ ...emptyAnswer, droppedCount: 4 }, today)
        .droppedCount,
    ).toBe(4);
    expect(
      selectStorableEnrichment(
        {
          ...emptyAnswer,
          droppedCount: 4,
          openJobs: [{ observedOn: "2027-01-01", openJobs: 1 }],
        },
        today,
      ).droppedCount,
    ).toBe(5);
  });

  it("stores no rows of a series that is not stored, and keeps its status", () => {
    const payload = selectStorableEnrichment(
      {
        droppedCount: 0,
        functionHeadcount: [
          { headcount: 1, observedOn: "2026-10-05", providerLabel: "Sales" },
        ],
        functionHeadcountStatus: "unrecognized",
        fundingRounds: [
          {
            amountUsd: 1,
            announcedOn: "2024-01-01",
            leadInvestors: null,
            roundType: "seed",
          },
        ],
        fundingStatus: "absent",
        openJobs: [{ observedOn: "2026-09-01", openJobs: 1 }],
        openJobsStatus: "unrecognized",
      },
      today,
    );
    expect(payload).toEqual({
      droppedCount: 0,
      functionHeadcount: [],
      functionHeadcountStatus: "unrecognized",
      fundingRounds: [],
      fundingStatus: "absent",
      openJobs: [],
      openJobsStatus: "unrecognized",
    });
  });
});

describe("the statuses", () => {
  it("lists the nine a fetch can hold", () => {
    expect(marketCompanyEnrichmentStatuses).toHaveLength(9);
  });
});
