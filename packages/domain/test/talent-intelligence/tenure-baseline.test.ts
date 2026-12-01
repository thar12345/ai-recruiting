import { describe, expect, expectTypeOf, it } from "vitest";

import vectors from "../../src/talent-intelligence/tenure-baseline.vectors.json" with { type: "json" };
import {
  buildTenureBaseline,
  compareTenureWithBaseline,
  resolveTenureBaseline,
  talentFunctionKeys,
  talentIntelligencePolicyDefaults,
  tenureBaselineCutoffMonth,
  tenureBaselineFunctionKeys,
  tenureBaselineGroupKey,
  tenureBaselineSettingsFromPolicy,
  tenureHistogramMedian,
  tenureSpanMonths,
  type ResolvedTenureBaseline,
  type StoredTenureBaseline,
  type TenureBaselineFigure,
  type TenureBaselineSettings,
  type TenureHistogram,
  type TenureSpan,
} from "../../src/index.js";

const settings: TenureBaselineSettings = tenureBaselineSettingsFromPolicy(
  talentIntelligencePolicyDefaults,
);
const companyId = "00000000-0000-4000-8000-000000000001";

const stored = (
  status: "usable" | "insufficient",
  medianMonths: number | null,
  stintCount: number,
): StoredTenureBaseline => ({
  status,
  medianMonths,
  stintCount,
  computedOn: "2026-11-23",
});

describe("tenure baseline settings", () => {
  it("reads the six policy settings and refuses a missing or non-integer one", () => {
    expect(settings).toEqual({
      minCompanyStints: 10,
      minSizeBandStints: 30,
      maxAgeYears: 6,
      typicalFromPercent: 75,
      longerFromPercent: 125,
      muchLongerFromPercent: 200,
    });
    expect(Object.isFrozen(settings)).toBe(true);
    const rest: Record<string, unknown> = {
      ...talentIntelligencePolicyDefaults,
    };
    delete rest.tenure_baseline_max_age_years;
    expect(() => tenureBaselineSettingsFromPolicy(rest)).toThrow(RangeError);
    expect(() =>
      tenureBaselineSettingsFromPolicy({
        ...talentIntelligencePolicyDefaults,
        tenure_typical_from_percent: 75.5,
      }),
    ).toThrow(RangeError);
  });

  it("gives no team called other a baseline", () => {
    expect(tenureBaselineFunctionKeys).toEqual(
      talentFunctionKeys.filter((key) => key !== "other"),
    );
  });
});

describe("tenure span months", () => {
  it.each(vectors.spanMonths)(
    "reads $name",
    ({ span, cutoffMonth, expected }) => {
      expect(tenureSpanMonths(span as TenureSpan, cutoffMonth)).toBe(expected);
    },
  );

  it("refuses a cut-off that is not the first of a month", () => {
    const span: TenureSpan = {
      startMonth: "2021-01-01",
      startPrecision: "month",
      endMonth: "2022-01-01",
      endPrecision: "month",
      isCurrent: false,
    };
    expect(() => tenureSpanMonths(span, "2020-11-15")).toThrow(RangeError);
    expect(() => tenureSpanMonths(span, "2020-13-01")).toThrow(RangeError);
  });
});

describe("tenure baseline cut-off month", () => {
  it("goes back whole years from the figures month", () => {
    expect(tenureBaselineCutoffMonth("2026-11-01", 6)).toBe("2020-11-01");
    expect(tenureBaselineCutoffMonth("2026-01-01", 1)).toBe("2025-01-01");
    expect(tenureBaselineCutoffMonth("2026-12-01", 30)).toBe("1996-12-01");
  });

  it("refuses a day that is not a month start and an age that is not whole years", () => {
    expect(() => tenureBaselineCutoffMonth("2026-11-02", 6)).toThrow(
      RangeError,
    );
    expect(() => tenureBaselineCutoffMonth("2026-11-01", 0)).toThrow(
      RangeError,
    );
    expect(() => tenureBaselineCutoffMonth("2026-11-01", 1.5)).toThrow(
      RangeError,
    );
    expect(() => tenureBaselineCutoffMonth("0003-11-01", 5)).toThrow(
      RangeError,
    );
  });
});

describe("tenure histogram median", () => {
  it("takes the middle of an odd count", () => {
    expect(tenureHistogramMedian([[7, 1]])).toBe(7);
    expect(
      tenureHistogramMedian([
        [3, 1],
        [8, 1],
        [20, 1],
      ]),
    ).toBe(8);
  });

  it("takes the floor of the mean of the two middle values of an even count", () => {
    expect(
      tenureHistogramMedian([
        [10, 1],
        [13, 1],
      ]),
    ).toBe(11);
    expect(
      tenureHistogramMedian([
        [10, 1],
        [11, 1],
      ]),
    ).toBe(10);
    expect(tenureHistogramMedian([[14, 4]])).toBe(14);
  });

  it("counts a month once for each span that stayed that long", () => {
    expect(
      tenureHistogramMedian([
        [10, 3],
        [40, 1],
      ]),
    ).toBe(10);
    expect(
      tenureHistogramMedian([
        [10, 2],
        [40, 2],
      ]),
    ).toBe(25);
    expect(
      tenureHistogramMedian([
        [1, 1],
        [1200, 2],
      ]),
    ).toBe(1200);
  });

  it("refuses a histogram that is empty, unsorted, repeated or out of range", () => {
    const refused: TenureHistogram[] = [
      [],
      [
        [10, 1],
        [10, 1],
      ],
      [
        [12, 1],
        [10, 1],
      ],
      [[0, 1]],
      [[1201, 1]],
      [[10, 0]],
      [[10, 1.5]],
      [[10.5, 1]],
      [[10, 10_000_001]],
    ];
    for (const histogram of refused) {
      expect(() => tenureHistogramMedian(histogram)).toThrow(RangeError);
    }
  });
});

describe("build tenure baseline", () => {
  const histogram = (count: number): TenureHistogram => [[12, count]];

  it("stores a company's stays below ten as insufficient with no median", () => {
    expect(buildTenureBaseline("company", histogram(9), settings)).toEqual({
      status: "insufficient",
      medianMonths: null,
      stintCount: 9,
    });
    expect(buildTenureBaseline("company", histogram(10), settings)).toEqual({
      status: "usable",
      medianMonths: 12,
      stintCount: 10,
    });
  });

  it("asks a size band for thirty", () => {
    expect(buildTenureBaseline("size_band", histogram(29), settings)).toEqual({
      status: "insufficient",
      medianMonths: null,
      stintCount: 29,
    });
    expect(buildTenureBaseline("size_band", histogram(30), settings)).toEqual({
      status: "usable",
      medianMonths: 12,
      stintCount: 30,
    });
  });

  it("follows a minimum a Member moved", () => {
    expect(
      buildTenureBaseline("company", histogram(12), {
        ...settings,
        minCompanyStints: 15,
      }).status,
    ).toBe("insufficient");
  });

  it("refuses an empty histogram", () => {
    expect(() => buildTenureBaseline("company", [], settings)).toThrow(
      RangeError,
    );
  });
});

describe("tenure baseline group key", () => {
  it("names the level, the company or band, and the team", () => {
    expect(tenureBaselineGroupKey("company", companyId, "engineering")).toBe(
      `company:${companyId}:engineering`,
    );
    expect(tenureBaselineGroupKey("size_band", "51_to_200", "sales")).toBe(
      "size_band:51_to_200:sales",
    );
  });
});

describe("resolve tenure baseline", () => {
  const resolve = (
    company: StoredTenureBaseline | null,
    sizeBandBaseline: StoredTenureBaseline | null,
    sizeBand: "51_to_200" | null = "51_to_200",
    functionKey: "engineering" | "other" = "engineering",
  ) =>
    resolveTenureBaseline(
      {
        marketCompanyId: companyId,
        functionKey,
        sizeBand,
        company,
        sizeBandBaseline,
      },
      settings,
    );

  it("answers from the company when its baseline is usable", () => {
    expect(
      resolve(stored("usable", 24, 12), stored("usable", 30, 100)),
    ).toEqual({
      level: "company",
      marketCompanyId: companyId,
      functionKey: "engineering",
      figure: { medianMonths: 24, stintCount: 12 },
      computedOn: "2026-11-23",
    });
  });

  it("falls back to the size band when the company has too few", () => {
    expect(
      resolve(stored("insufficient", null, 4), stored("usable", 30, 100)),
    ).toEqual({
      level: "size_band",
      marketCompanyId: companyId,
      functionKey: "engineering",
      sizeBand: "51_to_200",
      figure: { medianMonths: 30, stintCount: 100 },
      computedOn: "2026-11-23",
    });
    expect(resolve(null, stored("usable", 30, 100)).level).toBe("size_band");
  });

  it("answers none with both counts when neither level is usable", () => {
    expect(
      resolve(
        stored("insufficient", null, 4),
        stored("insufficient", null, 22),
      ),
    ).toEqual({
      level: "none",
      marketCompanyId: companyId,
      functionKey: "engineering",
      sizeBand: "51_to_200",
      companyStintCount: 4,
      sizeBandStintCount: 22,
    });
    expect(resolve(null, null)).toMatchObject({
      level: "none",
      companyStintCount: 0,
      sizeBandStintCount: 0,
    });
  });

  it("tries no band for a company with no headcount", () => {
    expect(resolve(null, stored("usable", 30, 100), null)).toEqual({
      level: "none",
      marketCompanyId: companyId,
      functionKey: "engineering",
      sizeBand: null,
      companyStintCount: 0,
      sizeBandStintCount: 0,
    });
  });

  it("checks the current minimum again, so a raised minimum hides a stored figure", () => {
    const raised = {
      ...settings,
      minCompanyStints: 15,
      minSizeBandStints: 200,
    };
    expect(
      resolveTenureBaseline(
        {
          marketCompanyId: companyId,
          functionKey: "engineering",
          sizeBand: "51_to_200",
          company: stored("usable", 24, 12),
          sizeBandBaseline: stored("usable", 30, 100),
        },
        raised,
      ),
    ).toMatchObject({
      level: "none",
      companyStintCount: 12,
      sizeBandStintCount: 100,
    });
  });

  it("does not trust a usable row that has no median", () => {
    expect(resolve(stored("usable", null, 40), null).level).toBe("none");
  });

  it("gives the team other no baseline", () => {
    expect(
      resolve(
        stored("usable", 24, 12),
        stored("usable", 30, 100),
        "51_to_200",
        "other",
      ),
    ).toMatchObject({ level: "none", functionKey: "other" });
  });

  it("never carries a median without the number of stays behind it", () => {
    expectTypeOf<TenureBaselineFigure>().toEqualTypeOf<
      Readonly<{ medianMonths: number; stintCount: number }>
    >();
    const company = resolve(stored("usable", 24, 12), null);
    if (company.level === "none") throw new Error("expected a figure");
    expect(Object.keys(company.figure).sort()).toEqual([
      "medianMonths",
      "stintCount",
    ]);
  });
});

describe("compare tenure with baseline", () => {
  const company: ResolvedTenureBaseline = {
    level: "company",
    marketCompanyId: companyId,
    functionKey: "engineering",
    figure: { medianMonths: 24, stintCount: 12 },
    computedOn: "2026-11-23",
  };

  it.each([
    [0, "shorter"],
    [17, "shorter"],
    [18, "typical"],
    [29, "typical"],
    [30, "longer"],
    [47, "longer"],
    [48, "much_longer"],
    [300, "much_longer"],
  ] as const)(
    "reads %i months against a median of 24 as %s",
    (months, name) => {
      expect(compareTenureWithBaseline(months, company, settings)).toEqual({
        comparison: name,
        monthsAtEmployer: months,
        baseline: company,
      });
    },
  );

  it("follows the percentages a Member set", () => {
    const custom = {
      typicalFromPercent: 50,
      longerFromPercent: 150,
      muchLongerFromPercent: 300,
    };
    expect(compareTenureWithBaseline(11, company, custom).comparison).toBe(
      "shorter",
    );
    expect(compareTenureWithBaseline(12, company, custom).comparison).toBe(
      "typical",
    );
    expect(compareTenureWithBaseline(36, company, custom).comparison).toBe(
      "longer",
    );
    expect(compareTenureWithBaseline(72, company, custom).comparison).toBe(
      "much_longer",
    );
  });

  it("carries the size band answer it used", () => {
    const band: ResolvedTenureBaseline = {
      level: "size_band",
      marketCompanyId: companyId,
      functionKey: "engineering",
      sizeBand: "51_to_200",
      figure: { medianMonths: 20, stintCount: 41 },
      computedOn: "2026-11-23",
    };
    expect(compareTenureWithBaseline(40, band, settings)).toEqual({
      comparison: "much_longer",
      monthsAtEmployer: 40,
      baseline: band,
    });
  });

  it("answers unknown when the months are not known", () => {
    expect(compareTenureWithBaseline(null, company, settings)).toEqual({
      comparison: "unknown",
      reason: "tenure_unknown",
      monthsAtEmployer: null,
      baseline: company,
    });
  });

  it("answers unknown with the counts it saw when no baseline answered", () => {
    const none: ResolvedTenureBaseline = {
      level: "none",
      marketCompanyId: companyId,
      functionKey: "engineering",
      sizeBand: null,
      companyStintCount: 4,
      sizeBandStintCount: 0,
    };
    expect(compareTenureWithBaseline(30, none, settings)).toEqual({
      comparison: "unknown",
      reason: "no_baseline",
      monthsAtEmployer: 30,
      baseline: none,
    });
  });

  it("refuses months that are negative or not whole", () => {
    expect(() => compareTenureWithBaseline(-1, company, settings)).toThrow(
      RangeError,
    );
    expect(() => compareTenureWithBaseline(1.5, company, settings)).toThrow(
      RangeError,
    );
  });
});
