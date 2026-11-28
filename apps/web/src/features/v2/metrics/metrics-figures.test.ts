import { describe, expect, it } from "vitest";

import { sampleMetricsAsOfMs } from "../sample-data/metrics";
import {
  availabilityOf,
  bucketUnit,
  buckets,
  costPerApproved,
  describeRate,
  emptyTotals,
  minimumSample,
  niceMax,
  percentileDisc,
  pipelineSteps,
  scopeRoles,
  summarise,
  tooltipAlign,
  trend,
} from "./metrics-figures";

describe("describeRate", () => {
  it("withholds the rate at 9 and shows it at 10", () => {
    expect(describeRate(6, 9)).toEqual({
      kind: "tooFew",
      numerator: 6,
      denominator: 9,
      needed: minimumSample,
    });
    expect(describeRate(5, 10)).toEqual({
      kind: "rate",
      ratio: 0.5,
      numerator: 5,
      denominator: 10,
    });
  });
});

describe("percentileDisc", () => {
  it("takes the value at the rank ceil(p * n), like the database", () => {
    const values = [90, 10, 20, 30, 40, 50, 60, 70, 80, 100];

    expect(percentileDisc(values, 0.5)).toBe(50);
    expect(percentileDisc(values, 0.9)).toBe(90);
  });

  it("is never the mean", () => {
    const values = [1, 1, 1, 1, 1, 1, 1, 1, 1, 1000];
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;

    expect(percentileDisc(values, 0.5)).toBe(1);
    expect(percentileDisc(values, 0.5)).not.toBe(mean);
  });

  it("answers nothing under 10 values", () => {
    expect(percentileDisc([1, 2, 3, 4, 5, 6, 7, 8, 9], 0.5)).toBeNull();
  });
});

describe("scopeRoles", () => {
  it("reads the focus as role ids", () => {
    expect(scopeRoles({ companyId: null, roleId: null })).toEqual([
      "fe",
      "pe",
      "ae",
      "hod",
    ]);
    expect(scopeRoles({ companyId: "string", roleId: null })).toEqual([
      "fe",
      "pe",
    ]);
    expect(scopeRoles({ companyId: "string", roleId: "pe" })).toEqual(["pe"]);
    expect(scopeRoles({ companyId: "harbor", roleId: null })).toEqual([]);
  });
});

describe("summarise", () => {
  it("adds the roles' figures and keeps cycles for one role only", () => {
    const all = summarise(["fe", "pe", "ae", "hod"], "90");
    const fe = summarise(["fe"], "90");

    expect(all.decided).toBeGreaterThan(fe.decided);
    expect(all.cycles).toEqual([]);
    expect(fe.cycles.length).toBeGreaterThan(0);
    expect(all.dwellSeconds).toHaveLength(all.decided);
  });

  it("reads All time as the year, because history is shorter", () => {
    expect(summarise(["fe"], "all")).toEqual(summarise(["fe"], "365"));
  });

  it("has nothing for no role", () => {
    expect(summarise([], "90")).toMatchObject({ ...emptyTotals, cycles: [] });
  });
});

describe("buckets", () => {
  it("gives 4 weekly points for 30 days and 13 for 90 days, ending in the as-of week", () => {
    const thirty = buckets("30");
    const ninety = buckets("90");

    expect(thirty).toHaveLength(4);
    expect(ninety).toHaveLength(13);
    expect(bucketUnit("30")).toBe("week");
    for (const list of [thirty, ninety]) {
      const last = list.at(-1)?.startMs ?? 0;
      expect(sampleMetricsAsOfMs - last).toBeLessThan(7 * 86_400_000);
      expect(sampleMetricsAsOfMs - last).toBeGreaterThanOrEqual(0);
    }
  });

  it("gives monthly points from June for a year and for all time", () => {
    const year = buckets("365");

    expect(bucketUnit("365")).toBe("month");
    expect(year).toHaveLength(6);
    expect(new Date(year[0]?.startMs ?? 0).getUTCMonth()).toBe(5);
    expect(buckets("all")).toEqual(year);
  });
});

describe("trend", () => {
  it("leaves a rate point out under the minimum in that bucket", () => {
    const points = trend(["pe"], "30");

    expect(points).toHaveLength(4);
    for (const point of points) {
      expect(point.approvalRate).toBeNull();
      expect(point.replyRate).toBeNull();
    }
  });

  it("shows a rate where the bucket has enough, and a gap where it does not", () => {
    const points = trend(["fe", "pe", "ae", "hod"], "90");

    expect(points.some((point) => point.replyRate === null)).toBe(true);
    expect(points.some((point) => point.replyRate !== null)).toBe(true);
    expect(points.every((point) => point.approvalRate !== null)).toBe(true);
  });
});

describe("costPerApproved", () => {
  it("keeps the amount under 10 approvals and flags it", () => {
    const few = costPerApproved({
      ...emptyTotals,
      approved: 3,
      secondLookApproved: 0,
      spendCents: 4590,
    });

    expect(few).toEqual({ cents: 1530, approvals: 3, fewApprovals: true });
  });

  it("counts second-look approvals and has no amount with no approval", () => {
    expect(
      costPerApproved({
        ...emptyTotals,
        approved: 8,
        secondLookApproved: 2,
        spendCents: 1000,
      }),
    ).toEqual({ cents: 100, approvals: 10, fewApprovals: false });
    expect(costPerApproved(emptyTotals)).toBeNull();
  });
});

describe("pipelineSteps", () => {
  it("has eleven steps and no rate against a step under 10", () => {
    const steps = pipelineSteps(summarise(["fe", "pe", "ae", "hod"], "90"));

    expect(steps).toHaveLength(11);
    expect(steps[0]?.conversion).toBeNull();
    expect(
      steps.find((step) => step.key === "clientApproved")?.conversion?.kind,
    ).toBe("tooFew");
    expect(steps.find((step) => step.key === "shown")?.conversion?.kind).toBe(
      "rate",
    );
  });
});

describe("tooltipAlign and niceMax", () => {
  it("anchors the first and last point inside the chart", () => {
    expect(tooltipAlign(0, 13)).toBe("start");
    expect(tooltipAlign(12, 13)).toBe("end");
    expect(tooltipAlign(5, 13)).toBe("center");
  });

  it("rounds an axis up to a multiple of the unit", () => {
    expect(niceMax(13, 4)).toBe(16);
    expect(niceMax(0, 4)).toBe(4);
  });
});

describe("availabilityOf", () => {
  it("fails each read on its own", () => {
    expect(availabilityOf("default")).toEqual({ outcome: true, review: true });
    expect(availabilityOf("outcome-unavailable")).toEqual({
      outcome: false,
      review: true,
    });
    expect(availabilityOf("review-unavailable")).toEqual({
      outcome: true,
      review: false,
    });
  });
});
