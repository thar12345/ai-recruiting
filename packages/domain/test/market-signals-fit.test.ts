import { describe, expect, it } from "vitest";

import vectors from "../src/market-signals/fit.vectors.json" with { type: "json" };
import {
  isMarketCompanyFit,
  isMarketOpennessFresh,
  marketFitDefaults,
  marketFitFailureReasons,
  marketFitRanges,
  marketIndustryKey,
  marketIndustryKeys,
  marketOpennessFreshDays,
  marketOpennessFreshScore,
} from "../src/index.js";

describe("market fit catalogue", () => {
  it("adds five companies a cycle, to at most 30, from companies of 200 people in a snapshot under 30 days old", () => {
    expect(marketFitDefaults).toEqual({
      headcountMaxAgeDays: 30,
      minHeadcount: 200,
      targetsMax: 30,
      targetsPerCycle: 5,
    });
  });

  it("allows the policy ranges its CHECKs allow", () => {
    expect(marketFitRanges).toEqual({
      headcountMaxAgeDays: [1, 365],
      minHeadcount: [1, 10_000_000],
      targetsMax: [0, 500],
      targetsPerCycle: [0, 50],
    });
  });

  it("counts a score for two days", () => {
    expect(marketOpennessFreshDays).toBe(2);
  });

  it("names the six reasons in the order they are checked", () => {
    expect([...marketFitFailureReasons]).toEqual([
      "no_role_industries",
      "no_industries",
      "industry_mismatch",
      "headcount_unknown",
      "headcount_stale",
      "headcount_below_floor",
    ]);
  });
});

describe("marketIndustryKey", () => {
  it.each([
    ["Software", "software"],
    ["  Fin Tech ", "fin tech"],
    ["Fin  Tech", "fin  tech"],
    ["\tSoftware", "\tsoftware"],
    ["   ", null],
    ["", null],
  ])("reads %j as %j", (label, key) => {
    expect(marketIndustryKey(label)).toBe(key);
  });

  it("lists the distinct keys of some labels in the order they first appear", () => {
    expect(
      marketIndustryKeys([
        "Software",
        " ",
        " software ",
        "Payments",
        "SOFTWARE",
      ]),
    ).toEqual(["software", "payments"]);
    expect(marketIndustryKeys([])).toEqual([]);
  });
});

describe("shared SQL and TypeScript market fit vectors", () => {
  it.each(vectors.fit)(
    "reads $name",
    ({
      asOf,
      expectedMatched,
      expectedReason,
      headcountMaxAgeDays,
      industries,
      latestHeadcount,
      latestSnapshotOn,
      minHeadcount,
      roleIndustryKeys,
    }) => {
      const result = isMarketCompanyFit(
        { industries, latestHeadcount, latestSnapshotOn },
        roleIndustryKeys,
        { headcountMaxAgeDays, minHeadcount },
        asOf,
      );
      if (expectedReason === null) {
        expect(result).toEqual({
          fit: true,
          matchedIndustries: expectedMatched,
        });
      } else {
        expect(result).toEqual({ fit: false, reason: expectedReason });
      }
    },
  );

  it("names every reason at least once, and each only from the closed list", () => {
    const named = new Set(
      vectors.fit.flatMap(({ expectedReason }) =>
        expectedReason === null ? [] : [expectedReason],
      ),
    );
    expect([...named].sort()).toEqual([...marketFitFailureReasons].sort());
  });

  it.each(vectors.freshScore)(
    "counts a score that is $name",
    ({ asOf, expected, score, scoredOn }) => {
      expect(marketOpennessFreshScore(score, scoredOn, asOf)).toBe(expected);
    },
  );
});

describe("isMarketOpennessFresh", () => {
  it("is false for a score that was never scored", () => {
    expect(isMarketOpennessFresh(null, "2026-12-01")).toBe(false);
  });

  it("is true up to two days after the day it was scored and false on the third", () => {
    expect(isMarketOpennessFresh("2026-11-29", "2026-12-01")).toBe(true);
    expect(isMarketOpennessFresh("2026-11-28", "2026-12-01")).toBe(false);
  });
});

describe("a company at the thresholds of a policy", () => {
  const rule = { headcountMaxAgeDays: 30, minHeadcount: 200 };
  const company = {
    industries: ["Software"],
    latestHeadcount: 200,
    latestSnapshotOn: "2026-11-01",
  };

  it("fits at exactly the floor and the age limit, and not one person or one day beyond", () => {
    expect(
      isMarketCompanyFit(company, ["software"], rule, "2026-12-01").fit,
    ).toBe(true);
    expect(
      isMarketCompanyFit(
        { ...company, latestHeadcount: 199 },
        ["software"],
        rule,
        "2026-12-01",
      ),
    ).toEqual({ fit: false, reason: "headcount_below_floor" });
    expect(
      isMarketCompanyFit(company, ["software"], rule, "2026-12-02"),
    ).toEqual({ fit: false, reason: "headcount_stale" });
  });
});
